function parseList(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function getAdminTelegramIds() {
  return parseList(process.env.ADMIN_TELEGRAM_ID);
}

function isAdminUser(user) {
  if (!user) return false;
  const ids = getAdminTelegramIds();
  const usernames = parseList(process.env.ADMIN_USERNAMES)
    .map((username) => username.replace(/^@/, '').toLowerCase());
  const username = String(user.username || '').replace(/^@/, '').toLowerCase();

  return Boolean(ids.includes(String(user.id)) || (username && usernames.includes(username)));
}

function isPrivateChatId(chatId) {
  const normalized = String(chatId || '');
  return /^[1-9]\d*$/.test(normalized) && Number.isSafeInteger(Number(normalized));
}

async function sendPrivateMessage(bot, chatId, text, options) {
  if (!isPrivateChatId(chatId)) {
    throw new Error(`Telegram recipient is not a private user chat: ${chatId}`);
  }
  return bot.telegram.sendMessage(String(chatId), text, options);
}

async function getConfiguredGroupChat(bot) {
  const chatId = String(process.env.TELEGRAM_GROUP_ID || '').trim();
  if (!chatId) throw new Error('TELEGRAM_GROUP_ID sozlanmagan');

  const chat = await bot.telegram.getChat(chatId);
  if (!chat || !['group', 'supergroup'].includes(chat.type)) {
    throw new Error('TELEGRAM_GROUP_ID faqat group yoki supergroup bo‘lishi kerak');
  }
  return { chatId, chat };
}

async function getConfiguredGroupChatId(bot) {
  const { chatId } = await getConfiguredGroupChat(bot);
  return chatId;
}

async function sendGroupMessage(bot, text, options) {
  const chatId = await getConfiguredGroupChatId(bot);
  return bot.telegram.sendMessage(chatId, text, options);
}

async function sendGroupDocument(bot, document, options) {
  const chatId = await getConfiguredGroupChatId(bot);
  return bot.telegram.sendDocument(chatId, document, options);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function listBroadcastRecipients(supabase) {
  const recipients = new Set(getAdminTelegramIds());
  const pageSize = 1000;
  let offset = 0;

  while (true) {
    const { data, error } = await supabase
      .from('bot_users')
      .select('telegram_id')
      .order('telegram_id', { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;

    for (const user of data || []) recipients.add(String(user.telegram_id));
    if (!data || data.length < pageSize) return [...recipients];
    offset += pageSize;
  }
}

async function deliverToPrivateUsers(bot, telegramIds, deliver, label) {
  let sentCount = 0;
  let failedCount = 0;

  for (const chatId of telegramIds) {
    if (!isPrivateChatId(chatId)) {
      failedCount += 1;
      console.error(`${label}: private chat ID noto‘g‘ri, yuborilmadi (${chatId})`);
      continue;
    }

    try {
      await deliver(String(chatId));
      sentCount += 1;
    } catch (error) {
      failedCount += 1;
      console.error(`${label}: ${chatId} ga yuborilmadi:`, error.message);
    }
    await sleep(40);
  }

  return { sentCount, failedCount };
}

async function broadcastMessage(bot, supabase, text, options) {
  const recipients = await listBroadcastRecipients(supabase);
  let groupSent = false;
  let groupError = null;
  try {
    await sendGroupMessage(bot, text, options);
    groupSent = true;
  } catch (error) {
    groupError = error.message;
    console.error('Guruhga xabar yuborilmadi:', error.message);
  }
  const result = await deliverToPrivateUsers(
    bot,
    recipients,
    (chatId) => sendPrivateMessage(bot, chatId, text, options),
    'Telegram xabar'
  );
  return { groupSent, groupError, recipientCount: recipients.length, ...result };
}

async function broadcastDocument(bot, supabase, document, options) {
  const recipients = await listBroadcastRecipients(supabase);
  await sendGroupDocument(bot, document, options);
  const result = await deliverToPrivateUsers(
    bot,
    recipients,
    (chatId) => bot.telegram.sendDocument(chatId, document, options),
    'Telegram hujjati'
  );
  return { groupSent: true, recipientCount: recipients.length, ...result };
}

module.exports = {
  broadcastDocument,
  broadcastMessage,
  deliverToPrivateUsers,
  getConfiguredGroupChat,
  getAdminTelegramIds,
  getConfiguredGroupChatId,
  isAdminUser,
  isPrivateChatId,
  listBroadcastRecipients,
  sendGroupDocument,
  sendGroupMessage,
  sendPrivateMessage,
};

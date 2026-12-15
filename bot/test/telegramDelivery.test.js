const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getConfiguredGroupChatId,
  isAdminUser,
  isPrivateChatId,
  listBroadcastRecipients,
} = require('../src/utils/telegramDelivery');

test('admin access uses only configured Telegram ID and usernames', () => {
  const previous = {
    id: process.env.ADMIN_TELEGRAM_ID,
    usernames: process.env.ADMIN_USERNAMES,
    legacyIds: process.env.ADMIN_IDS,
  };
  process.env.ADMIN_TELEGRAM_ID = '12345';
  process.env.ADMIN_USERNAMES = '@Owner, SecondAdmin';
  process.env.ADMIN_IDS = '99999';

  assert.equal(isAdminUser({ id: 12345 }), true);
  assert.equal(isAdminUser({ id: 10, username: 'OWNER' }), true);
  assert.equal(isAdminUser({ id: 10, username: 'SecondAdmin' }), true);
  assert.equal(isAdminUser({ id: 99999 }), false);
  assert.equal(isAdminUser({ id: 10, username: 'guest' }), false);

  if (previous.id === undefined) delete process.env.ADMIN_TELEGRAM_ID;
  else process.env.ADMIN_TELEGRAM_ID = previous.id;
  if (previous.usernames === undefined) delete process.env.ADMIN_USERNAMES;
  else process.env.ADMIN_USERNAMES = previous.usernames;
  if (previous.legacyIds === undefined) delete process.env.ADMIN_IDS;
  else process.env.ADMIN_IDS = previous.legacyIds;
});

test('only positive Telegram user IDs are accepted as private chats', () => {
  assert.equal(isPrivateChatId('12345'), true);
  assert.equal(isPrivateChatId('-10012345'), false);
  assert.equal(isPrivateChatId('0'), false);
  assert.equal(isPrivateChatId('username'), false);
});

test('configured broadcast target must resolve to a group or supergroup', async () => {
  const previous = process.env.TELEGRAM_GROUP_ID;
  process.env.TELEGRAM_GROUP_ID = '-100123';
  const bot = { telegram: { getChat: async () => ({ type: 'supergroup' }) } };
  assert.equal(await getConfiguredGroupChatId(bot), '-100123');

  await assert.rejects(
    getConfiguredGroupChatId({
      telegram: { getChat: async () => ({ type: 'channel' }) },
    }),
    /faqat group yoki supergroup/
  );

  if (previous === undefined) delete process.env.TELEGRAM_GROUP_ID;
  else process.env.TELEGRAM_GROUP_ID = previous;
});

test('broadcast recipients include guests as well as linked bot users', async () => {
  const supabase = {
    from: () => ({
      select() { return this; },
      order() { return this; },
      range: async () => ({
        data: [
          { telegram_id: 1001, is_guest: true },
          { telegram_id: 1002, is_guest: false },
        ],
        error: null,
      }),
    }),
  };

  assert.deepEqual(await listBroadcastRecipients(supabase), ['1001', '1002']);
});

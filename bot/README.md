# SMARTIX Telegram bot

## Auto-Quiz setup

1. Apply `supabase/migrations/20261217_auto_quiz.sql` to the Supabase project before starting the bot.
2. Set `TELEGRAM_GROUP_ID` to the target group or supergroup. Set `TELEGRAM_GROUP_LINK` to its HTTPS `t.me` invite URL when the bot cannot read the group's invite link.
3. Enable inline mode for the bot in @BotFather so the quiz share button can return inline results.
4. Ensure the bot can post polls and messages in the target group. The quiz scheduler uses the `Asia/Tashkent` timezone.

Admins listed by `ADMIN_TELEGRAM_ID` or `ADMIN_USERNAMES` can manage questions and pause or resume scheduled quizzes from **🧠 Quiz bo‘limi**.

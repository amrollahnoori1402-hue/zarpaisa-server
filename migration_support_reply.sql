-- Run this only if support_messages already exists and does not yet have this column.
ALTER TABLE support_messages ADD COLUMN telegram_message_id INTEGER;

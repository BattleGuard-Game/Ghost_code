-- Phase 7: Add unread_count to conversation_participants for DM notifications
ALTER TABLE conversation_participants ADD COLUMN unread_count INTEGER DEFAULT 0;
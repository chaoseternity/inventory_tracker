-- Migration 0010: link a member barcode (nfc_cards) to a user account.
--
-- Until now a kiosk loan stored only the name printed on the barcode, so it never appeared on
-- the member's profile, could not be returned from their account, and could never receive an
-- overdue reminder. With the link, loans made with the barcode are recorded under the account.
--
-- Plain ADD COLUMN: no table rebuild, so no implicit DELETE and no cascades (see 0009).
-- Existing barcodes stay unlinked (NULL) until an admin links them.

ALTER TABLE nfc_cards ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_nfc_cards_user ON nfc_cards(user_id);

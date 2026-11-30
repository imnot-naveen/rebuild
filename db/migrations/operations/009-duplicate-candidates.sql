CREATE INDEX IF NOT EXISTS assistance_request_duplicate_candidates_idx
    ON assistance_request (event_id, category_code, created_at)
    WHERE review_state <> 'rejected';

-- Additive UF manager review storage only. No questionnaire, task or existing data rewrite.
BEGIN;
CREATE UNIQUE INDEX IF NOT EXISTS form_attachments_response_attachment_unique
  ON form_attachments(form_response_id, attachment_id);
CREATE TABLE IF NOT EXISTS ultrasound_image_reviews (
  form_response_id text PRIMARY KEY REFERENCES form_responses(form_response_id),
  attachment_id text NOT NULL,
  marked_by_user_id text NOT NULL REFERENCES users(user_id),
  marked_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ultrasound_image_reviews_response_attachment_fk
    FOREIGN KEY (form_response_id, attachment_id)
    REFERENCES form_attachments(form_response_id, attachment_id)
);
COMMIT;

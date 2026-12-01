import { foreignKey, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { formResponses } from "./visits";
import { formAttachments } from "./form-attachments";
import { users } from "./sync-auth";

/** Scientific image review is separate from immutable questionnaire answers and workflow. */
export const ultrasoundImageReviews = pgTable("ultrasound_image_reviews", {
  form_response_id: text("form_response_id").primaryKey().references(() => formResponses.form_response_id),
  attachment_id: text("attachment_id").notNull(),
  marked_by_user_id: text("marked_by_user_id").notNull().references(() => users.user_id),
  marked_at: timestamp("marked_at", { withTimezone: true }).notNull().defaultNow(),
}, table => ({
  responseAttachment: foreignKey({ name: "ultrasound_image_reviews_response_attachment_fk",
    columns: [table.form_response_id, table.attachment_id],
    foreignColumns: [formAttachments.form_response_id, formAttachments.attachment_id] }),
}));

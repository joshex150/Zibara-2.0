import mongoose, { Schema, models } from 'mongoose';

// Admin edits only. The defaults live in lib/mail/templates.ts, so a template
// with no document here is simply at its default and "Reset" deletes the row.
const MailTemplateSchema = new Schema({
  key: { type: String, required: true, unique: true },
  subject: String,
  preheader: String,
  heading: String,
  body: String,
  footer: String,
  updatedBy: String,
  updatedAt: { type: Date, default: Date.now },
});

export default models.MailTemplate || mongoose.model('MailTemplate', MailTemplateSchema);

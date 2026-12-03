import mongoose, { Schema, models } from 'mongoose';

// One piece of a session recording: a gzipped JSON array of rrweb events,
// stored exactly as the browser compressed it. A recording is one browser tab;
// its pieces play back in `seq` order.
const AnalyticsRecordingSchema = new Schema({
  sessionId: { type: String, required: true },
  recordingId: { type: String, required: true },
  seq: { type: Number, required: true },
  startedAt: { type: Date, required: true },
  endedAt: { type: Date, required: true },
  events: { type: Number, default: 0 },
  size: { type: Number, required: true },
  data: { type: Buffer, required: true },
  createdAt: { type: Date, default: Date.now },
}, { versionKey: false });

AnalyticsRecordingSchema.index({ recordingId: 1, seq: 1 }, { unique: true });
AnalyticsRecordingSchema.index({ sessionId: 1, recordingId: 1, seq: 1 });
AnalyticsRecordingSchema.index({ createdAt: 1 });

export default models.AnalyticsRecording || mongoose.model('AnalyticsRecording', AnalyticsRecordingSchema);

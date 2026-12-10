const mongoose = require('mongoose');

const ConversationContextSchema = new mongoose.Schema({
  sessionId: { type: String, required: true, index: true },
  timestamp: { type: Date, default: Date.now },
  speaker: { type: String, enum: ['Deaf', 'Hearing'], required: true },
  message: { type: String },
  glosses: [{ type: String }]
});

module.exports = mongoose.model('ConversationContext', ConversationContextSchema);

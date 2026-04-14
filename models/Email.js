const mongoose = require('mongoose');

const EmailSchema = new mongoose.Schema({
    to: { type: String, required: true },
    subject: { type: String, required: true },
    text: { type: String, required: true },
    time: { type: Date, default: Date.now }
}, { timestamps: true });

module.exports = mongoose.model('Email', EmailSchema);

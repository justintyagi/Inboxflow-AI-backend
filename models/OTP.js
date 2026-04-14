const mongoose = require('mongoose');

const OTPSchema = new mongoose.Schema({
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    otp: { type: String, required: true },
    timestamp: { type: Date, default: Date.now },
    attempts: { type: Number, default: 0 }
});

// Set TTL index: expire after 10 minutes (600 seconds)
OTPSchema.index({ timestamp: 1 }, { expireAfterSeconds: 600 });

module.exports = mongoose.model('OTP', OTPSchema);

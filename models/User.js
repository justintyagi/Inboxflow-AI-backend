const mongoose = require('mongoose');

const LinkedAccountSchema = new mongoose.Schema({
    id: { type: Number, default: Date.now },
    email: { type: String, required: true },
    appPassword: { type: String, required: true },
    provider: { type: String, default: 'gmail' },
    label: { type: String, default: 'secondary' },
    status: { type: String, default: 'connected' }
});

const UserSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true }, // Keep existing ID system for compatibility
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true },
    linkedAccounts: [LinkedAccountSchema]
}, { timestamps: true });

module.exports = mongoose.model('User', UserSchema);

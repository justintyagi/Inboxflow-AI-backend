require('dotenv').config();
const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');
const User = require('./models/User');
const Email = require('./models/Email');
const OTP = require('./models/OTP');

const DATA_FILE = path.join(__dirname, 'data.json');
const MONGODB_URI = process.env.MONGODB_URI;

async function migrate() {
    if (!MONGODB_URI) {
        console.error('❌ MONGODB_URI missing in .env');
        process.exit(1);
    }

    try {
        await mongoose.connect(MONGODB_URI);
        console.log('✅ Connected to MongoDB');

        if (!fs.existsSync(DATA_FILE)) {
            console.log('ℹ️ No data.json found. Nothing to migrate.');
            process.exit(0);
        }

        const raw = fs.readFileSync(DATA_FILE);
        const data = JSON.parse(raw);

        // Migrate Users
        if (data.users && data.users.length > 0) {
            console.log(`⏳ Migrating ${data.users.length} users...`);
            for (const userData of data.users) {
                // Check if user already exists to avoid duplicates
                const exists = await User.findOne({ email: userData.email.toLowerCase() });
                if (!exists) {
                    await User.create({
                        id: userData.id,
                        name: userData.name,
                        email: userData.email,
                        password: userData.password,
                        linkedAccounts: userData.linkedAccounts || []
                    });
                }
            }
            console.log('✅ Users migrated');
        }

        // Migrate Emails
        if (data.emails && data.emails.length > 0) {
            console.log(`⏳ Migrating ${data.emails.length} email records...`);
            const emailDocs = data.emails.map(e => ({
                to: e.to,
                subject: e.subject,
                text: e.text,
                time: new Date(e.time)
            }));
            await Email.insertMany(emailDocs);
            console.log('✅ Emails migrated');
        }

        // Migrate OTPs
        if (data.pendingOTPs && Object.keys(data.pendingOTPs).length > 0) {
            console.log(`⏳ Migrating ${Object.keys(data.pendingOTPs).length} pending OTPs...`);
            for (const email in data.pendingOTPs) {
                const otpData = data.pendingOTPs[email];
                await OTP.findOneAndUpdate(
                    { email: email.toLowerCase() },
                    {
                        otp: otpData.otp,
                        timestamp: new Date(otpData.timestamp),
                        attempts: otpData.attempts || 0
                    },
                    { upsert: true }
                );
            }
            console.log('✅ OTPs migrated');
        }

        console.log('🏁 Migration completed successfully!');
        process.exit(0);
    } catch (err) {
        console.error('❌ Migration failed:', err.message);
        process.exit(1);
    }
}

migrate();

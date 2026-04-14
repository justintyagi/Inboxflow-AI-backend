require('dotenv').config();
const nodemailer = require('nodemailer');

const SMTP_USER = process.env.GMAIL_USER;
const SMTP_PASS = process.env.GMAIL_PASS;

if (!SMTP_USER || !SMTP_PASS) {
    console.error("❌ GMAIL_USER or GMAIL_PASS missing from .env");
    process.exit(1);
}

const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: {
        user: SMTP_USER,
        pass: SMTP_PASS
    }
});

console.log(`📡 Testing SMTP for: ${SMTP_USER}...`);

transporter.verify((error, success) => {
    if (error) {
        console.error("❌ SMTP Verification Failed:");
        console.error(error);
        if (error.code === 'EAUTH') {
            console.log("\n💡 AUTHENTICATION FAILED. Likely issues:");
            console.log("1. App Password is incorrect.");
            console.log("2. 2FA is not enabled on the Gmail account.");
            console.log("3. Google is blocking the connection.");
        }
    } else {
        console.log("✅ SMTP Server is ready! Your credentials are valid.");
        
        // Optional: Send a test mail
        transporter.sendMail({
            from: SMTP_USER,
            to: SMTP_USER,
            subject: "SMTP Test Mail",
            text: "If you received this, your SMTP configuration is working perfectly."
        }).then(() => {
            console.log("📧 Test email sent to yourself successfully!");
        }).catch(err => {
            console.error("❌ Failed to send test email:", err.message);
        });
    }
});

require('dotenv').config();
const express = require("express");
const cors = require("cors");
const nodemailer = require("nodemailer");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const path = require("path");
const mongoose = require("mongoose");

// Models
const User = require("./models/User");
const Email = require("./models/Email");
const OTP = require("./models/OTP");

// MongoDB Connection
const MONGODB_URI = process.env.MONGODB_URI;
if (!MONGODB_URI) {
    console.error("⚠️  CRITICAL: MONGODB_URI missing from .env file!");
} else {
    mongoose.connect(MONGODB_URI)
        .then(() => console.log("✅ MongoDB Connected Successfully"))
        .catch(err => {
            console.error("❌ MongoDB Connection Error:", err.message);
            console.log("💡 TIP: Make sure MongoDB is running locally or check your MONGODB_URI.");
        });
}

// --- DIAGNOSTICS: Catch why the backend is exiting ---
process.on('uncaughtException', (err) => {
    console.error('❌ FATAL: Uncaught Exception:', err.message);
    console.error(err.stack);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('❌ FATAL: Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('SIGINT', () => {
    console.log('\n🛑 SIGINT (Ctrl+C) received. Shutting down...');
    process.exit(0);
});

process.on('exit', (code) => {
    console.log(`🔚 Process exited with code: ${code}`);
});

// Heartbeat to prove the event loop is alive
setInterval(() => {
    // Hidden heartbeat, doesn't print to keep logs clean
}, 60000);
// ---------------------------------------------------

const app = express();
const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET || "inboxflow-super-secret-2026";

// --- NODEMAILER CONFIGURATION ---
const SMTP_USER = process.env.GMAIL_USER;
const SMTP_PASS = process.env.GMAIL_PASS;

if (!SMTP_USER || !SMTP_PASS) {
    console.error("⚠️  CRITICAL: GMAIL_USER or GMAIL_PASS missing from .env file!");
}

const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true, // Use SSL
    auth: {
        user: SMTP_USER,
        pass: SMTP_PASS
    }
});

// Helper for dynamic provider SMTP config
function getSMTPConfig(email, password, provider) {
    const domain = email.split('@')[1]?.toLowerCase();
    
    // Auto-detect provider if not explicitly provided
    let detectedProvider = provider;
    if (!detectedProvider) {
        if (domain && (domain.includes('gmail') || domain.includes('googlemail'))) {
            detectedProvider = 'gmail';
        } else if (domain && (domain.includes('outlook') || domain.includes('hotmail') || domain.includes('live') || domain.includes('msn'))) {
            detectedProvider = 'outlook';
        } else {
            detectedProvider = 'generic';
        }
    }

    if (detectedProvider === 'gmail') {
        return {
            service: 'gmail',
            auth: { user: email, pass: password }
        };
    } else if (detectedProvider === 'outlook') {
        return {
            host: "smtp.office365.com",
            port: 587,
            secure: false, // STARTTLS
            auth: { user: email, pass: password },
            tls: { ciphers: 'SSLv3' }
        };
    } else {
        // Generic SMTP fallback or others
        return {
            host: domain ? `smtp.${domain}` : null,
            port: 587,
            secure: false,
            auth: { user: email, pass: password }
        };
    }
}


// Verify connection on startup (Optional in dev)
if (SMTP_USER && SMTP_PASS) {
    transporter.verify((error, success) => {
        if (error) {
            console.log("------------------------------------------");
            console.error("❌ SMTP Configuration Error:", error.message);
            if (error.message.includes("535")) {
                console.error("\n💡 ACTION REQUIRED: SMTP Authentication failed (Error 535).");
                console.error("1. Visit: https://myaccount.google.com/apppasswords");
                console.error("2. Generate a new App Password for 'Mail'.");
                console.error("3. Update GMAIL_PASS in your .env file.");
            } else {
                console.error("\n💡 TIP: Please check your internet connection and .env settings.");
            }
            console.log("------------------------------------------");
        } else {
            console.log("✅ SMTP Server is ready (Service: Gmail)");
        }
    });
} else {
    console.log("------------------------------------------");
    console.log("ℹ️  DEVELOPMENT MODE: SMTP Credentials missing.");
    console.log("   Verification codes will be printed to the console.");
    console.log("------------------------------------------");
}

// Initial load removed - Handled by Mongoose

// Middleware
app.use(cors({ origin: "*" }));
app.use(express.json());

// Serve static files from the frontend directory
const frontendPath = path.join(__dirname, "../client");
app.use(express.static(frontendPath));
// Also allow accessing via /frontend path for compatibility with some dev tools
app.use("/frontend", express.static(frontendPath));

// Root route to serve index.html
app.get("/", (req, res) => {
    res.sendFile(path.join(frontendPath, "index.html"));
});

let activeCampaigns = {}; // Store for background campaign progress

function normalizeEmail(email) {
    if (!email) return "";
    return email.trim().toLowerCase();
}

/**
 * Normalizes OTP by removing all non-numeric characters.
 */
function normalizeOTP(otp) {
    if (!otp) return "";
    return otp.toString().replace(/\D/g, '');
}

// Memory store for OTPs (No longer just memory, it's persisted now)
// let pendingOTPs = {}; // Already declared above

// Helper to generate 6-digit OTP
function generateOTP() {
    return Math.floor(100000 + Math.random() * 900000).toString();
}

// ---------------------- OTP SEND (FOR REGISTER) ----------------------
app.post("/api/auth/send-otp", async (req, res) => {
    const email = normalizeEmail(req.body.email);
    const { type } = req.body;
    if (!email) return res.status(400).json({ message: "Email required" });

    // For registration, check if user already exists
    if (type === 'register') {
        const userExists = await User.findOne({ email });
        if (userExists) {
            console.warn(`⚠️  Registration Blocked: Email [${email}] is already registered.`);
            return res.status(409).json({ message: "User already exists. Please log in." });
        }
    }

    const otp = generateOTP();
    
    try {
        await OTP.findOneAndUpdate(
            { email },
            { otp, timestamp: Date.now(), attempts: 0 },
            { upsert: true, new: true }
        );

        console.log("\n" + "=".repeat(40));
        console.log(`🔑  REGISTRATION OTP  🔑`);
        console.log(`User: ${email}`);
        console.log(`Code: [ ${otp} ]`);
        console.log("=".repeat(40) + "\n");

        await transporter.sendMail({
            from: `"InboxFlow AI" <${SMTP_USER}>`,
            to: email,
            subject: "Your InboxFlow AI Verification Code",
            text: `Your InboxFlow AI Verification Code is: ${otp}. This code will expire in 10 minutes.`,
            html: `
                <div style="font-family: sans-serif; max-width: 400px; padding: 25px; border: 1px solid #f0f0f0; border-radius: 16px; background-color: #ffffff; color: #1a1a1a;">
                    <div style="text-align: center; margin-bottom: 20px;">
                        <i style="color: #F4C753; font-size: 2rem;">⚡ InboxFlow AI</i>
                    </div>
                    <h2 style="margin-top: 0; color: #333;">Verification Code</h2>
                    <p style="color: #666; font-size: 1rem;">Enter the following code to verify your account:</p>
                    <div style="font-size: 2.5rem; font-weight: 800; background: #f8f9fa; padding: 20px; border-radius: 12px; text-align: center; letter-spacing: 8px; color: #000; margin: 20px 0; border: 1px dashed #ddd;">
                        ${otp}
                    </div>
                </div>
            `
        });
        console.log(`📧 OTP sent successfully to: ${email}`);
        res.json({ message: "OTP sent successfully" });
    } catch (err) {
        console.error(`❌ OTP send failed for ${email}:`, err.message);
        res.status(500).json({ 
            message: "SMTP Error: Failed to send email.", 
            otp: otp, 
            error: err.message 
        });
    }
});

// ---------------------- LOGIN INITIAL (PASSWORD CHECK) ----------------------
app.post("/api/auth/login-init", async (req, res) => {
    const email = normalizeEmail(req.body.email);
    console.log(`\nAttempting login-init for: ${email}`);
    const { password } = req.body;
    
    const user = await User.findOne({ email });
    if (!user) return res.status(401).json({ message: "Invalid email or password" });

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) return res.status(401).json({ message: "Invalid email or password" });

    // Password matches, now send OTP
    const otp = generateOTP();
    
    try {
        await OTP.findOneAndUpdate(
            { email },
            { otp, timestamp: Date.now(), attempts: 0 },
            { upsert: true, new: true }
        );

        console.log("\n" + "=".repeat(40));
        console.log(`🔑  LOGIN OTP  🔑`);
        console.log(`User: ${email}`);
        console.log(`Code: [ ${otp} ]`);
        console.log("=".repeat(40) + "\n");

        await transporter.sendMail({
            from: `"InboxFlow AI Security" <${SMTP_USER}>`,
            to: email,
            subject: "Login Verification Code | InboxFlow AI",
            text: `Your login verification code is: ${otp}. Protect your account: Never share this code.`,
            html: `
                <div style="font-family: sans-serif; max-width: 400px; padding: 25px; border: 1px solid #f0f0f0; border-radius: 16px; background-color: #ffffff; color: #1a1a1a;">
                    <div style="text-align: center; margin-bottom: 20px;">
                        <i style="color: #F4C753; font-size: 2rem;">🔒 InboxFlow Security</i>
                    </div>
                    <h2 style="margin-top: 0; color: #333;">Login Verification</h2>
                    <p style="color: #666; font-size: 1rem;">Use the code below to complete your sign-in:</p>
                    <div style="font-size: 2.5rem; font-weight: 800; background: #fff9e6; padding: 20px; border-radius: 12px; text-align: center; letter-spacing: 8px; color: #d9a028; margin: 20px 0; border: 1px solid #f4c753;">
                        ${otp}
                    </div>
                </div>
            `
        });
        console.log(`📧 Login OTP sent successfully to: ${email}`);
        res.json({ message: "OTP sent for verification" });
    } catch (err) {
        console.error(`❌ Login OTP send failed for ${email}:`, err.message);
        res.status(500).json({ 
            message: "SMTP Error: Failed to send email.", 
            otp: otp, 
            error: err.message 
        });
    }
});

// ====================== REGISTER ======================
app.post("/api/auth/register", async (req, res) => {
    const email = normalizeEmail(req.body.email);
    const { name, password, otp } = req.body;

    if (!name || !email || !password || !otp) {
        return res.status(400).json({ message: "All fields including OTP are required" });
    }

    // Verify OTP
    const record = await OTP.findOne({ email });
    const normalizedInputOtp = normalizeOTP(otp);
    
    if (!record) {
        return res.status(401).json({ message: "No verification code found for this email. Please request a new one." });
    }

    // Check if expired (10 mins) - Though TTL does this, we verify just in case
    if (Date.now() - record.timestamp > 600000) {
        await OTP.deleteOne({ email });
        return res.status(401).json({ message: "Your verification code has expired. Please request a new one." });
    }

    if (record.otp !== normalizedInputOtp) {
        console.warn(`⚠️  Verification failed for ${email}: Expected ${record.otp}, got ${normalizedInputOtp}`);
        return res.status(401).json({ message: "Invalid verification code. Please check your email and try again." });
    }

    await OTP.deleteOne({ email }); // Verify success, remove code

    const userExists = await User.findOne({ email });
    if (userExists) {
        return res.status(409).json({ message: "User already exists" });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const newUser = await User.create({
        id: Date.now().toString(),
        name,
        email,
        password: hashedPassword,
        linkedAccounts: []
    });

    console.log("✅ User registered:", email);

    const token = jwt.sign(
        { id: newUser.id, email: newUser.email, name: newUser.name },
        JWT_SECRET,
        { expiresIn: "7d" }
    );

    res.json({ 
        message: "User registered successfully",
        token: token,
        user: { 
            id: newUser.id, 
            name: newUser.name, 
            email: newUser.email,
            linkedAccounts: []
        }
    });
});

// ====================== LOGIN ======================
app.post("/api/auth/login", async (req, res) => {
    const email = normalizeEmail(req.body.email);
    console.log(`\nAttempting final login for: ${email}`);
    const { otp } = req.body;

    if (!email || !otp) {
        return res.status(400).json({ message: "Email and OTP are required" });
    }

    const record = await OTP.findOne({ email });
    const normalizedInputOtp = normalizeOTP(otp);

    if (!record) {
        return res.status(401).json({ message: "No verification code found. Please log in again." });
    }

    // Expiry check
    if (Date.now() - record.timestamp > 600000) {
        await OTP.deleteOne({ email });
        return res.status(401).json({ message: "Verification code expired. Please request a new one." });
    }

    if (record.otp !== normalizedInputOtp) {
        console.warn(`⚠️  Login verification failed for ${email}: Expected ${record.otp}, got ${normalizedInputOtp}`);
        return res.status(401).json({ message: "Invalid verification code" });
    }

    await OTP.deleteOne({ email });

    const user = await User.findOne({ email });
    if (!user) return res.status(404).json({ message: "User record lost" });

    const token = jwt.sign(
        { id: user.id, email: user.email, name: user.name },
        JWT_SECRET,
        { expiresIn: "7d" }
    );

    console.log("✅ Login successful for:", email);

    res.json({
        message: "Login successful",
        token: token,
        user: { 
            id: user.id, 
            name: user.name, 
            email: user.email,
            linkedAccounts: user.linkedAccounts || []
        }
    });
});

// ====================== FORGOT PASSWORD ======================
app.post("/api/auth/forgot-password-init", async (req, res) => {
    const email = normalizeEmail(req.body.email);
    if (!email) return res.status(400).json({ message: "Email is required" });

    const user = await User.findOne({ email });
    if (!user) return res.status(404).json({ message: "No account found with this email" });

    const otp = generateOTP();
    
    try {
        await OTP.findOneAndUpdate(
            { email },
            { otp, timestamp: Date.now(), attempts: 0 },
            { upsert: true, new: true }
        );

        console.log("\n" + "=".repeat(40));
        console.log(`🔑  RESET OTP  🔑`);
        console.log(`User: ${email}`);
        console.log(`Code: [ ${otp} ]`);
        console.log("=".repeat(40) + "\n");

        await transporter.sendMail({
            from: `"InboxFlow AI Support" <${SMTP_USER}>`,
            to: email,
            subject: "Reset Your Password | InboxFlow AI",
            html: `
                <div style="font-family: sans-serif; max-width: 400px; padding: 20px; border: 1px solid #eee; border-radius: 12px;">
                    <h2 style="color: #F4C753;">Password Reset</h2>
                    <p>Use the following code to reset your password:</p>
                    <div style="font-size: 2rem; font-weight: bold; background: #f9f9f9; padding: 10px; border-radius: 8px; text-align: center; letter-spacing: 5px; color: #111;">
                        ${otp}
                    </div>
                    <p style="color: #666; font-size: 0.8rem; margin-top: 20px;">If you didn't request this, you can safely ignore this email.</p>
                </div>
            `
        });
        console.log(`📧 Forgot Password OTP sent successfully to: ${email}`);
        res.json({ message: "Verification code sent to your email" });
    } catch (err) {
        console.error(`❌ Forgot Password OTP send failed for ${email}:`, err.message);
        res.status(500).json({ 
            message: "SMTP Error: Failed to send email.", 
            otp: otp, 
            error: err.message 
        });
    }
});

app.post("/api/auth/reset-password", async (req, res) => {
    const email = normalizeEmail(req.body.email);
    const { otp, newPassword } = req.body;

    if (!email || !otp || !newPassword) {
        return res.status(400).json({ message: "All fields are required" });
    }

    const record = await OTP.findOne({ email });
    const normalizedInputOtp = normalizeOTP(otp);

    if (!record) {
        return res.status(401).json({ message: "No reset session found. Please start over." });
    }

    // Expiry check
    if (Date.now() - record.timestamp > 600000) {
        await OTP.deleteOne({ email });
        return res.status(401).json({ message: "Verification code expired. Please request a new one." });
    }

    if (record.otp !== normalizedInputOtp) {
        console.warn(`⚠️  Reset verification failed for ${email}: Expected ${record.otp}, got ${normalizedInputOtp}`);
        return res.status(401).json({ message: "Invalid verification code" });
    }

    const user = await User.findOne({ email });
    if (!user) return res.status(404).json({ message: "User not found" });

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    user.password = hashedPassword;
    await user.save();
    
    await OTP.deleteOne({ email });

    console.log(`🔐 Password reset successful for: ${email}`);
    res.json({ message: "Password reset successfully. You can now log in." });
});

// ====================== UPDATE PROFILE ======================
app.put("/api/auth/update", async (req, res) => {
    const { name } = req.body;
    const email = normalizeEmail(req.body.email);
    const token = req.headers.authorization?.split(" ")[1];

    if (!token) return res.status(401).json({ message: "Authentication required" });

    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        const user = await User.findOne({ id: decoded.id });

        if (!user) return res.status(404).json({ message: "User not found" });

        const oldEmail = normalizeEmail(user.email);
        let emailChanged = false;

        if (email && email !== oldEmail) {
            emailChanged = true;
            user.email = email;

            // Send notification to old email
            try {
                await transporter.sendMail({
                    from: `"InboxFlow AI Security" <${SMTP_USER}>`,
                    to: oldEmail,
                    subject: "Security Alert: Email Address Changed",
                    text: `Hello ${name || user.name},\n\nWe received a request to change your account email to ${email}.\n\nIf you did not request this, please secure your account immediately.`
                });
                console.log(`📧 Change notification sent to old email: ${oldEmail}`);
            } catch(e) {
                console.error("Failed to send notification to old email", e);
            }
        }

        if (name) user.name = name;
        await user.save();

        // Generate new token with updated details
        const newToken = jwt.sign(
            { id: user.id, email: user.email, name: user.name },
            JWT_SECRET,
            { expiresIn: "7d" }
        );

        res.json({ 
            message: "Profile updated", 
            token: newToken, 
            user: { 
                id: user.id, 
                name: user.name, 
                email: user.email,
                linkedAccounts: user.linkedAccounts || []
            }
        });
    } catch (err) {
        res.status(401).json({ message: "Invalid or expired token" });
    }
});

// ====================== LINK ACCOUNT ======================
app.post("/api/auth/link-account", async (req, res) => {
    const email = normalizeEmail(req.body.email);
    const { password } = req.body;
    let { provider } = req.body; // password is the Google App Password
    const token = req.headers.authorization?.split(" ")[1];

    if (!token) return res.status(401).json({ message: "Authentication required" });

    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        const mainUser = await User.findOne({ id: decoded.id });
        if (!mainUser) return res.status(404).json({ message: "Main user not found" });

        // Authenticate the App Password with the correct provider's SMTP
        let testTransport;
        try {
            const smtpConfig = getSMTPConfig(email, password, provider);
            if (!smtpConfig.service && !smtpConfig.host) {
                return res.status(400).json({ message: "Could not determine SMTP settings for this domain. Please contact support." });
            }
            testTransport = nodemailer.createTransport(smtpConfig);
            await testTransport.verify();
            
            // If it verified, update the provider based on what we detected/used
            provider = provider || (email.includes('gmail') ? 'gmail' : (email.includes('outlook') || email.includes('hotmail') ? 'outlook' : 'generic'));
        } catch (smtpErr) {
            console.error("SMTP verification failed:", smtpErr.message);
            return res.status(401).json({ 
                message: `Authentication failed for ${provider || 'account'}. Please ensure you are using a valid App Password.`,
                details: smtpErr.message
            });
        }


        // Prevent self-linking or duplicate linking
        mainUser.linkedAccounts = mainUser.linkedAccounts || [];
        if (normalizeEmail(mainUser.email) === email || mainUser.linkedAccounts.find(a => normalizeEmail(a.email) === email)) {
             return res.status(400).json({ message: "Account is already linked or is primary" });
        }

        const newLink = {
            id: Date.now(),
            email: email,
            appPassword: password, // Save securely for sending
            provider: provider || 'gmail',
            label: 'secondary',
            status: 'connected'
        };

        mainUser.linkedAccounts.push(newLink);
        await mainUser.save();
        console.log(`🔗 Authenticated & Linked SMTP Account: ${email} to user: ${mainUser.email}`);

        // Strip the App Password before sending the model to the frontend
        const safeLink = { ...newLink };
        delete safeLink.appPassword;

        res.json({ message: "Account linked successfully", linkedAccount: safeLink, user: mainUser });
    } catch (e) {
        console.error("Link account error:", e);
        res.status(401).json({ message: "Invalid token or server error" });
    }
});

// ====================== SINGLE EMAIL (Compose) ======================
// --- NODEMAILER CONFIGURATION MOVED TO TOP ---

app.post("/api/email/send", async (req, res) => {
    const { to, subject, text } = req.body;
    const from = normalizeEmail(req.body.from);
    const token = req.headers.authorization?.split(" ")[1];

    if (!token) {
        return res.status(401).json({ message: "Authentication required" });
    }

    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        const mainUser = await User.findOne({ id: decoded.id });

        if (!to || !subject || !text) {
            return res.status(400).json({ message: "To, subject and text are required" });
        }

        const senderEmail = from && from !== 'rotate' ? from : SMTP_USER;
        
        // Dynamically instantiate the correct transport if they linked a real App Password
        let activeTransporter = transporter;
        let actualFrom = `"${senderEmail}" <${SMTP_USER}>`; // Fallback Spoof
        
        if (mainUser && mainUser.linkedAccounts) {
            const linkedAcc = mainUser.linkedAccounts.find(acc => normalizeEmail(acc.email) === senderEmail);
            if (linkedAcc && linkedAcc.appPassword) {
                console.log(`🔒 Using authentic transport for: ${linkedAcc.email} (${linkedAcc.provider})`);
                const smtpConfig = getSMTPConfig(linkedAcc.email, linkedAcc.appPassword, linkedAcc.provider);
                activeTransporter = nodemailer.createTransport(smtpConfig);
                actualFrom = linkedAcc.email; 
            }
        }


        await activeTransporter.sendMail({
            from: `"${mainUser?.name || 'InboxFlow AI'}" <${actualFrom}>`, 
            replyTo: senderEmail, 
            to: to,
            subject: subject,
            text: text,
            html: `
                <div style="font-family: sans-serif; line-height: 1.6; color: #333;">
                    <div style="margin-bottom: 20px;">
                        ${text.replace(/\n/g, '<br>')}
                    </div>
                    <div style="margin-top: 30px; padding-top: 20px; border-top: 1px solid #eee; font-size: 0.8rem; color: #999;">
                        Sent via <strong>InboxFlow AI</strong> - Reach the Inbox, Every Time.
                    </div>
                </div>
            `
        });

        await Email.create({ to, subject, text, time: new Date() });
        console.log(`📧 Email sent successfully to: ${to} (Sender: ${senderEmail})`);

        res.json({ message: "Email sent successfully" });
    } catch (err) {
        console.error(`❌ Send error for ${to}:`, err.message);
        res.status(500).json({ message: "Failed to send email: " + err.message });
    }
});

// ====================== BULK SEND (with background processing) ======================
app.post("/api/email/bulk", async (req, res) => {
    const { subject, text, recipients, delay } = req.body;
    const requestedDelay = parseInt(delay) || 5; // Default to 5s if not provided
    const from = normalizeEmail(req.body.from);
    const token = req.headers.authorization?.split(" ")[1];

    if (!token) return res.status(401).json({ message: "Authentication required" });

    if (!subject || !text || !recipients || !Array.isArray(recipients) || recipients.length === 0) {
        return res.status(400).json({ message: "Subject, text and recipients array required" });
    }

    let decoded;
    try {
        decoded = jwt.verify(token, JWT_SECRET);
    } catch (e) {
        return res.status(401).json({ message: "Invalid token" });
    }

    const campaignId = Date.now().toString();
    console.log(`🚀 Starting bulk campaign ${campaignId} for ${recipients.length} recipients. Delay: ${requestedDelay}s`);

    // Initialize campaign status
    activeCampaigns[campaignId] = {
        id: campaignId,
        total: recipients.length,
        sent: 0,
        failed: 0,
        status: "processing",
        startTime: new Date(),
        queue: [] // For live visual log
    };

    // Respond immediately so frontend doesn't time out
    res.json({
        message: "Campaign started in background",
        campaignId: campaignId
    });

    // Start background process
    (async () => {
        const mainUser = await User.findOne({ id: decoded.id });
        let availableAccounts = [];
        if (mainUser && mainUser.linkedAccounts) {
            availableAccounts = mainUser.linkedAccounts.filter(acc => acc.appPassword);
        }

        for (let i = 0; i < recipients.length; i++) {
            // Add subtle jitter to delay (±1s) and ensure it's at least 1s
            const jitterDelay = (requestedDelay * 1000) + (Math.random() * 2000 - 1000);
            if (i > 0) await new Promise(r => setTimeout(r, Math.max(1000, jitterDelay)));

            let to = recipients[i];
            let senderEmail = from && from !== 'rotate' ? from : null;
            
            if (from === 'rotate' && availableAccounts.length > 0) {
                const rotateIndex = i % availableAccounts.length;
                senderEmail = availableAccounts[rotateIndex].email;
            } else if (!senderEmail) {
                senderEmail = SMTP_USER;
            }

            try {
                let activeTransporter = transporter;
                let actualFrom = `"${senderEmail}" <${SMTP_USER}>`;

                if (mainUser && mainUser.linkedAccounts) {
                    const linkedAcc = mainUser.linkedAccounts.find(acc => normalizeEmail(acc.email) === senderEmail);
                    if (linkedAcc && linkedAcc.appPassword) {
                        const smtpConfig = getSMTPConfig(linkedAcc.email, linkedAcc.appPassword, linkedAcc.provider);
                        activeTransporter = nodemailer.createTransport(smtpConfig);
                        actualFrom = linkedAcc.email;
                    }
                }


                await activeTransporter.sendMail({
                    from: `"${mainUser?.name || 'InboxFlow AI'}" <${actualFrom}>`,
                    replyTo: senderEmail,
                    to: to,
                    subject: subject,
                    text: text,
                    headers: {
                        "List-Unsubscribe": `<mailto:${senderEmail}?subject=unsubscribe>`,
                        "Precedence": "bulk",
                        "X-Campaign-ID": campaignId
                    },
                    html: `
                        <div style="font-family: sans-serif; line-height: 1.6; color: #333;">
                            <div style="margin-bottom: 20px;">
                                ${text.replace(/\n/g, '<br>')}
                            </div>
                            <div style="margin-top: 40px; padding-top: 20px; border-top: 1px solid #eee; font-size: 0.75rem; color: #999; text-align: center;">
                                <p>You received this email from ${mainUser?.name || 'a user'} via InboxFlow AI.</p>
                                <p><a href="mailto:${senderEmail}?subject=unsubscribe" style="color: #3b82f6;">Unsubscribe</a> from future mailings.</p>
                            </div>
                        </div>
                    `
                });

                await Email.create({ to, subject, text, time: new Date() });
                activeCampaigns[campaignId].sent++;
                activeCampaigns[campaignId].queue.push({ to, status: "sent", time: new Date().toLocaleTimeString() });
                console.log(`✅ [Campaign ${campaignId}] Sent to: ${to}`);
            } catch (err) {
                console.error(`❌ [Campaign ${campaignId}] Failed to ${to}:`, err.message);
                activeCampaigns[campaignId].failed++;
                activeCampaigns[campaignId].queue.push({ to, status: "failed", time: new Date().toLocaleTimeString(), error: err.message });
            }
        }

        activeCampaigns[campaignId].status = "completed";
        activeCampaigns[campaignId].endTime = new Date();
        console.log(`🏁 Campaign ${campaignId} finished. Sent: ${activeCampaigns[campaignId].sent}, Failed: ${activeCampaigns[campaignId].failed}`);
    })();
});

// Endpoint to poll campaign status
app.get("/api/email/bulk-status/:id", (req, res) => {
    const campaignId = req.params.id;
    if (!activeCampaigns[campaignId]) {
        return res.status(404).json({ message: "Campaign not found" });
    }
    res.json(activeCampaigns[campaignId]);
});

// ====================== HISTORY ======================
app.get("/api/email/history", async (req, res) => {
    try {
        const history = await Email.find().sort({ time: -1 });
        res.json(history);
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch history" });
    }
});

app.listen(PORT, () => {
    console.log(`🚀 Backend running on https://bulk-mail-1-z18n.onrender.com`);
});
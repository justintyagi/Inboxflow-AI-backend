const axios = require('axios');

async function testSendOtp() {
    try {
        console.log("Sending OTP request to https://bulk-mail-1-z18n.onrender.com/api/auth/send-otp...");
        const res = await axios.post('https://bulk-mail-1-z18n.onrender.com/api/auth/send-otp', {
            email: 'jusy4523@gmail.com',
            type: 'register'
        });
        console.log("Success:", res.data);
    } catch (err) {
        console.error("Error:", err.response ? err.response.data : err.message);
    }
}

testSendOtp();

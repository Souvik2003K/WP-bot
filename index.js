const express = require('express');
const qrcode = require('qrcode');
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const { google } = require('googleapis');
const stream = require('stream');
const fs = require('fs');
const path = require('path');

const app = express();

require('dotenv').config();

const PORT = process.env.PORT || 3000;

// Google Drive Configuration - OAuth Credentials
const GOOGLE_DRIVE_FOLDER_ID = process.env.GOOGLE_DRIVE_FOLDER_ID;

// OAuth2 Credentials - Get from Google Cloud Console
const OAUTH_CREDENTIALS = {
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    redirect_uri: process.env.GOOGLE_REDIRECT_URI  // Changed to redirect_uri (singular)
};

// Refresh token (will be generated after first auth)
let REFRESH_TOKEN = process.env.GOOGLE_REFRESH_TOKEN; // Leave as is for now

// Your WhatsApp number
const YOUR_WHATSAPP_NUMBER = process.env.YOUR_WHATSAPP_NUMBER;

// Validate required environment variables
const requiredEnvVars = [
    'GOOGLE_DRIVE_FOLDER_ID',
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'YOUR_WHATSAPP_NUMBER'
];

requiredEnvVars.forEach(envVar => {
    if (!process.env[envVar]) {
        throw new Error(`Missing required environment variable: ${envVar}`);
    }
});

// Demo retail outlets
const RETAIL_OUTLETS = [
    '1️⃣ 1st Retail',
    '2️⃣ 2nd Retail',
    '3️⃣ 3rd Retail',
    '4️⃣ 4th Retail',
    '5️⃣ 5th Retail'
];

// Issues list
const ISSUES = [
    '1️⃣ Free Air not working',
    '2️⃣ Washroom bad condition'
];

// Store user sessions
const userSessions = new Map();

// Initialize Google Drive with OAuth2
const oauth2Client = new google.auth.OAuth2(
    OAUTH_CREDENTIALS.client_id,
    OAUTH_CREDENTIALS.client_secret,
    OAUTH_CREDENTIALS.redirect_uri  // ✅ Direct access, no array indexing
);


// Set credentials if refresh token exists
if (REFRESH_TOKEN && REFRESH_TOKEN !== "YOUR_REFRESH_TOKEN_HERE") {
    oauth2Client.setCredentials({
        refresh_token: REFRESH_TOKEN
    });
}

const drive = google.drive({ version: 'v3', auth: oauth2Client });

// ==================== GOOGLE DRIVE UPLOAD FUNCTION ====================
async function uploadToGoogleDrive(fileBuffer, fileName, mimeType, userId) {
    try {
        const bufferStream = new stream.PassThrough();
        bufferStream.end(fileBuffer);

        const response = await drive.files.create({
            requestBody: {
                name: `${userId}_${Date.now()}_${fileName}`,
                parents: [GOOGLE_DRIVE_FOLDER_ID],
                mimeType: mimeType
            },
            media: {
                mimeType: mimeType,
                body: bufferStream
            },
            fields: 'id, name, webViewLink, webContentLink'
        });

        console.log(`✅ Uploaded to Google Drive: ${response.data.name}`);
        
        // Make file accessible to anyone with link
        await drive.permissions.create({
            fileId: response.data.id,
            requestBody: {
                role: 'reader',
                type: 'anyone'
            }
        });

        return response.data;
    } catch (error) {
        console.error('❌ Google Drive upload error:', error.message);
        throw error;
    }
}

// ==================== WHATSAPP CLIENT SETUP ====================
const whatsapp = new Client({
    authStrategy: new LocalAuth(),
    puppeteer: {
        headless: true,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-accelerated-2d-canvas',
            '--no-first-run',
            '--no-zygote',
            '--single-process',
            '--disable-gpu'
        ]
    }
});

whatsapp.on('qr', (qr) => {
    console.log('\n📱 ========================================');
    console.log('SCAN THIS QR CODE WITH YOUR WHATSAPP:');
    console.log('==========================================\n');
    require('qrcode-terminal').generate(qr, { small: true });
    console.log('\n==========================================');
    console.log('Open WhatsApp > Settings > Linked Devices');
    console.log('==========================================\n');
});

whatsapp.on('authenticated', () => {
    console.log('✅ WhatsApp authenticated successfully!');
});

whatsapp.on('ready', () => {
    console.log('\n✅✅✅ WhatsApp Bot is READY and RUNNING! ✅✅✅\n');
});

whatsapp.on('disconnected', (reason) => {
    console.log('⚠️ WhatsApp disconnected:', reason);
});

whatsapp.on('auth_failure', (msg) => {
    console.error('❌ Authentication failure:', msg);
});

// ==================== MESSAGE HANDLER ====================
whatsapp.on('message', async (message) => {
    const userId = message.from;
    const messageBody = message.body.trim();
    
    console.log(`📨 Message from ${userId}: ${messageBody}`);
    
    // Initialize session if doesn't exist
    if (!userSessions.has(userId)) {
        userSessions.set(userId, {
            step: 0,
            outlet: null,
            issues: [],
            receipt: null,
            receiptDriveLink: null,
            proofImages: [],
            proofDriveLinks: []
        });
    }
    
    const session = userSessions.get(userId);
    
    try {
        // Step 0: Welcome
        if (session.step === 0 && (messageBody.toLowerCase() === 'hi' || messageBody.toLowerCase() === 'hello' || messageBody.toLowerCase() === 'start')) {
            session.step = 1;
            await message.reply(`🙏 Welcome to Petrol Pump Feedback System!

We value your feedback and want to improve our services.

Please select your retail outlet by typing the number:

${RETAIL_OUTLETS.join('\n')}

Type the number (1-5) of your outlet:`);
        }
        
        // Step 1: Select outlet
        else if (session.step === 1) {
            const outletNum = parseInt(messageBody);
            if (outletNum >= 1 && outletNum <= RETAIL_OUTLETS.length) {
                session.outlet = RETAIL_OUTLETS[outletNum - 1];
                session.step = 2;
                
                await message.reply(`✅ Selected: ${session.outlet}

😔 We're sorry to hear you had a bad experience.

Please select the issue(s) you faced:

${ISSUES.join('\n')}

*You can select multiple issues.*
Type numbers separated by commas (e.g., 1,2,5):`);
            } else {
                await message.reply('❌ Invalid selection. Please type a number between 1-5.');
            }
        }
        
        // Step 2: Select issues
        else if (session.step === 2) {
            const issueNumbers = messageBody.split(',').map(n => parseInt(n.trim())).filter(n => n >= 1 && n <= ISSUES.length);
            
            if (issueNumbers.length > 0) {
                session.issues = issueNumbers.map(n => ISSUES[n - 1]);
                session.step = 3;
                
                await message.reply(`✅ Issues recorded:
${session.issues.map(i => '• ' + i).join('\n')}

📄 Please upload your receipt image.

*Just send the image directly (no text needed)*`);
            } else {
                await message.reply('❌ Invalid selection. Please type valid numbers separated by commas (e.g., 1,2)');
            }
        }
        
        // Step 3: Receipt upload
        else if (session.step === 3) {
            if (message.hasMedia) {
                await message.reply('⏳ Uploading receipt to Google Drive...');
                
                try {
                    const media = await message.downloadMedia();
                    const buffer = Buffer.from(media.data, 'base64');
                    
                    // Upload to Google Drive
                    const driveFile = await uploadToGoogleDrive(
                        buffer,
                        media.filename || 'receipt.jpg',
                        media.mimetype,
                        userId.replace('@c.us', '')
                    );
                    
                    session.receipt = {
                        mimetype: media.mimetype,
                        filename: driveFile.name,
                        driveId: driveFile.id
                    };
                    session.receiptDriveLink = driveFile.webViewLink;
                    session.step = 4;
                    
                    await message.reply(`✅ Receipt uploaded successfully to Google Drive!

📸 Now please upload proof images of the issues you faced.

*You can send multiple images one by one.*

After uploading all images, type *"DONE"*`);
                } catch (error) {
                    console.error('Error uploading receipt:', error);
                    await message.reply('❌ Failed to upload receipt. Please try again or type START to restart.');
                }
            } else {
                await message.reply('❌ Please send an image of your receipt.');
            }
        }
        
        // Step 4: Proof images upload
        else if (session.step === 4) {
            if (messageBody.toLowerCase() === 'done') {
                if (session.proofImages.length === 0) {
                    await message.reply('⚠️ Please upload at least one proof image before typing DONE.');
                } else {
                    session.step = 5;
                    
                    // Create summary
                    const summary = `
📋 *FEEDBACK SUMMARY*

🏪 *Outlet:* ${session.outlet}

❌ *Issues Reported:*
${session.issues.map(i => '• ' + i.replace(/^\d️⃣\s*/, '')).join('\n')}

📄 *Receipt:* Uploaded ✓
📸 *Proof Images:* ${session.proofImages.length} image(s) uploaded ✓

🔗 *View Your Submission:*
Receipt: ${session.receiptDriveLink}
${session.proofDriveLinks.map((link, i) => `Proof ${i + 1}: ${link}`).join('\n')}

---
✅ *Your feedback has been submitted successfully!*

Thank you for helping us improve our services. We take your concerns seriously and will investigate this matter.

🔗 *Useful Links:*
• Customer Care: https://example.com/support
• Track Complaint: https://example.com/track
• Our Locations: https://example.com/locations
• FAQs: https://example.com/faq

📞 *Contact Us:*
Phone: 1800-XXX-XXXX
Email: feedback@petrolpump.com

---
Type *"START"* to submit another feedback.`;

                    await message.reply(summary);
                    
                    // Log the feedback
                    console.log('\n=== NEW FEEDBACK RECEIVED ===');
                    console.log('User:', userId);
                    console.log('Outlet:', session.outlet);
                    console.log('Issues:', session.issues);
                    console.log('Receipt Drive Link:', session.receiptDriveLink);
                    console.log('Proof Images:', session.proofImages.length);
                    console.log('Proof Drive Links:', session.proofDriveLinks);
                    console.log('============================\n');
                    
                    // Reset session
                    userSessions.delete(userId);
                }
            } else if (message.hasMedia) {
                await message.reply('⏳ Uploading image to Google Drive...');
                
                try {
                    const media = await message.downloadMedia();
                    const buffer = Buffer.from(media.data, 'base64');
                    
                    // Upload to Google Drive
                    const driveFile = await uploadToGoogleDrive(
                        buffer,
                        media.filename || `proof_${session.proofImages.length + 1}.jpg`,
                        media.mimetype,
                        userId.replace('@c.us', '')
                    );
                    
                    session.proofImages.push({
                        mimetype: media.mimetype,
                        filename: driveFile.name,
                        driveId: driveFile.id
                    });
                    session.proofDriveLinks.push(driveFile.webViewLink);
                    
                    await message.reply(`✅ Image ${session.proofImages.length} uploaded to Google Drive!

You can:
• Send more images, or
• Type *"DONE"* to finish`);
                } catch (error) {
                    console.error('Error uploading proof image:', error);
                    await message.reply('❌ Failed to upload image. Please try again.');
                }
            } else {
                await message.reply('Please send an image or type *"DONE"* when finished.');
            }
        }
        
        // Handle restart
        else if (messageBody.toLowerCase() === 'start' || messageBody.toLowerCase() === 'restart') {
            userSessions.delete(userId);
            userSessions.set(userId, {
                step: 1,
                outlet: null,
                issues: [],
                receipt: null,
                receiptDriveLink: null,
                proofImages: [],
                proofDriveLinks: []
            });
            
            await message.reply(`🔄 Starting fresh!

Please select your retail outlet:

${RETAIL_OUTLETS.join('\n')}

Type the number (1-5):`);
        }
        
        // Default response
        else {
            await message.reply(`I didn't understand that. 

Current step: ${getStepDescription(session.step)}

Type *"START"* to restart the feedback process.`);
        }
        
    } catch (error) {
        console.error('Error handling message:', error);
        await message.reply('❌ An error occurred. Please type *"START"* to begin again.');
        userSessions.delete(userId);
    }
});

function getStepDescription(step) {
    const descriptions = {
        0: 'Waiting for greeting',
        1: 'Select outlet',
        2: 'Select issues',
        3: 'Upload receipt',
        4: 'Upload proof images',
        5: 'Completed'
    };
    return descriptions[step] || 'Unknown';
}

// Initialize WhatsApp
console.log('🔄 Initializing WhatsApp client...');
whatsapp.initialize().catch(err => {
    console.error('❌ Failed to initialize WhatsApp:', err);
    process.exit(1);
});

// ==================== EXPRESS ROUTES ====================

// OAuth flow - Step 1: Redirect to Google
app.get('/auth', (req, res) => {
    const authUrl = oauth2Client.generateAuthUrl({
        access_type: 'offline',
        scope: ['https://www.googleapis.com/auth/drive.file'],
        prompt: 'consent'
    });
    res.redirect(authUrl);
});

// OAuth flow - Step 2: Handle callback
app.get('/oauth2callback', async (req, res) => {
    const { code } = req.query;
    
    try {
        const { tokens } = await oauth2Client.getToken(code);
        oauth2Client.setCredentials(tokens);
        
        res.send(`
            <html>
            <head>
                <title>Google Drive Connected</title>
                <style>
                    body {
                        font-family: Arial, sans-serif;
                        background: #4CAF50;
                        color: white;
                        text-align: center;
                        padding: 50px;
                    }
                    .box {
                        background: white;
                        color: #333;
                        padding: 30px;
                        border-radius: 10px;
                        display: inline-block;
                        margin-top: 20px;
                    }
                    code {
                        background: #f5f5f5;
                        padding: 10px;
                        display: block;
                        margin: 20px 0;
                        border-radius: 5px;
                        word-break: break-all;
                    }
                </style>
            </head>
            <body>
                <h1>✅ Google Drive Connected Successfully!</h1>
                <div class="box">
                    <h2>📋 Copy this Refresh Token:</h2>
                    <code>${tokens.refresh_token}</code>
                    <p><strong>Instructions:</strong></p>
                    <ol style="text-align: left;">
                        <li>Copy the token above</li>
                        <li>Open your code file</li>
                        <li>Replace <code>YOUR_REFRESH_TOKEN_HERE</code> with this token</li>
                        <li>Restart your server</li>
                    </ol>
                </div>
            </body>
            </html>
        `);
        
        console.log('\n✅ REFRESH TOKEN GENERATED:');
        console.log(tokens.refresh_token);
        console.log('\nCopy this token and replace YOUR_REFRESH_TOKEN_HERE in your code\n');
        
    } catch (error) {
        console.error('Error getting tokens:', error);
        res.send('Authentication failed. Check console for errors.');
    }
});

// Home page - Display QR code
app.get('/', async (req, res) => {
    const whatsappLink = `https://wa.me/${YOUR_WHATSAPP_NUMBER}?text=Hi`;
    const qrCodeDataURL = await qrcode.toDataURL(whatsappLink);
    
    res.send(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>Petrol Pump Feedback</title>
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <style>
                * { margin: 0; padding: 0; box-sizing: border-box; }
                body {
                    font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
                    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
                    min-height: 100vh;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    padding: 20px;
                }
                .container {
                    background: white;
                    padding: 20px;
                    border-radius: 20px;
                    box-shadow: 0 20px 60px rgba(0,0,0,0.3);
                    text-align: center;
                    max-width: 500px;
                    width: 100%;
                }
                .logo { font-size: 60px; margin-bottom: 5px; }
                h1 { color: #333; margin-bottom: 5px; font-size: 28px; }
                .subtitle { color: #666; margin-bottom: 30px; font-size: 16px; }
                .qr-container {
                    background: #f8f9fa;
                    padding: 10px;
                    border-radius: 15px;
                    margin: 15px 0;
                    border: 3px dashed #667eea;
                }
                img { border-radius: 10px; }
                .button {
                    display: inline-block;
                    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
                    color: white;
                    padding: 15px 40px;
                    text-decoration: none;
                    border-radius: 50px;
                    font-weight: bold;
                    margin-top: 20px;
                    transition: transform 0.3s, box-shadow 0.3s;
                    box-shadow: 0 4px 15px rgba(102, 126, 234, 0.4);
                }
                .button:hover {
                    transform: translateY(-2px);
                    box-shadow: 0 6px 20px rgba(102, 126, 234, 0.6);
                }
                .feature {
                    display: inline-block;
                    background: #e8eaf6;
                    color: #667eea;
                    padding: 8px 16px;
                    border-radius: 20px;
                    margin: 5px;
                    font-size: 14px;
                    font-weight: 600;
                }
            </style>
        </head>
        <body>
            <div class="container">
                <div class="logo">⛽</div>
                <h1>Feedback System</h1>
                <p class="subtitle">Share your experience and help us improve</p>
                
                <div class="qr-container">
                    <img src="${qrCodeDataURL}" alt="WhatsApp QR Code" width="220" height="220">
                    <p style="margin-top: 15px; color: #666; font-size: 14px;">
                        📱 Scan with your phone camera
                    </p>
                </div>
                
                
            </div>
        </body>
        </html>
    `);
});

// Test Google Drive upload
app.get('/test-drive', async (req, res) => {
    try {
        console.log('Testing Google Drive upload...');
        const testBuffer = Buffer.from('Test file content - ' + new Date().toISOString());
        const result = await uploadToGoogleDrive(
            testBuffer,
            'test.txt',
            'text/plain',
            'test-user'
        );
        res.json({
            success: true,
            message: 'Google Drive upload successful!',
            file: result
        });
    } catch (error) {
        console.error('Test failed:', error);
        res.status(500).json({
            success: false,
            error: error.message,
            hint: 'Make sure you have completed OAuth authentication at /auth'
        });
    }
});

// API endpoint to get stats
app.get('/api/stats', (req, res) => {
    res.json({
        activeSessions: userSessions.size,
        outlets: RETAIL_OUTLETS.length,
        issueTypes: ISSUES.length
    });
});

app.listen(PORT, () => {
    console.log(`\n🚀 Server running at http://localhost:${PORT}`);
    console.log(`📱 View QR code at: http://localhost:${PORT}`);
    console.log(`🔑 Setup Google Drive: http://localhost:${PORT}/auth`);
    console.log(`🧪 Test Google Drive: http://localhost:${PORT}/test-drive\n`);
});
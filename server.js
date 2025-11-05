require('dotenv').config();
const express = require('express');
const mysql = require('mysql2/promise');
const bodyParser = require('body-parser');
const nodemailer = require('nodemailer');
const cron = require('node-cron');
const cors = require('cors');
const path=require('path')

const app = express();
app.use(cors());
app.use(bodyParser.json());
app.use(express.static('public'));
const PORT = process.env.PORT || 4000;

// Create DB pool
const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: process.env.DB_PORT || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '2407',
  database: process.env.DB_NAME || 'reminder_app',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

// Configure nodemailer transport
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT) || 587,
  secure: false, // upgrade later with STARTTLS
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS
  }
});

// Test SMTP connection at startup
transporter.verify().then(() => console.log('SMTP ready')).catch(err => console.warn('SMTP verify failed:', err.message));
    app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});
// API: Create reminder
app.post('/api/reminders', async (req, res) => {
  try {
    const { title, message = '', to_email, scheduled_at } = req.body;
    if (!title || !to_email || !scheduled_at) return res.status(400).json({ error: 'missing fields' });

    const conn = await pool.getConnection();
    const [result] = await conn.execute(
      'INSERT INTO reminders (user_id, title, message, to_email, scheduled_at) VALUES (?,?,?,?,?)',
      [user_id, title, message, to_email, scheduled_at]
    );
    conn.release();
    res.json({ id: result.insertId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'server error' });
  }
});

// API: Get reminders (optionally filter by sent)
app.get('/api/reminders', async (req, res) => {
  try {
    const { sent } = req.query; // '0' or '1' optional
    let query = 'SELECT * FROM reminders ORDER BY scheduled_at ASC';
    const params = [];
    if (sent === '0' || sent === '1') {
      query = 'SELECT * FROM reminders WHERE sent = ? ORDER BY scheduled_at ASC';
      params.push(sent);
    }
    const conn = await pool.getConnection();
    const [rows] = await conn.execute(query, params);
    conn.release();
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'server error' });
  }
});
app.get('/api/test-email', async (req, res) => {
  try {
    await transporter.sendMail({
      from: process.env.EMAIL_FROM || process.env.SMTP_USER,
      to: 'your_other_email@gmail.com',
      subject: 'Test Email',
      text: 'This is a test email from Nodemailer'
    });
    res.send('Email sent successfully');
  } catch (err) {
    console.error(err);
    res.status(500).send('Email failed: ' + err.message);
  }
});


// API: Delete reminder
app.delete('/api/reminders/:user_id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!id) return res.status(400).json({ error: 'invalid id' });
    const conn = await pool.getConnection();
    await conn.execute('DELETE FROM reminders WHERE user_id = ?', [id]);
    conn.release();
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'server error' });
  }
});

// Scheduler job: runs every minute (or as configured) to find due reminders and send emails
const SCHEDULER_CRON = process.env.SCHEDULER_CRON || '*/1 * * * *';
cron.schedule(SCHEDULER_CRON, async () => {
  try {
    console.log('Scheduler tick:', new Date().toISOString());
    const conn = await pool.getConnection();

    // Get reminders that are due and not sent (scheduled_at <= now)
    const [rows] = await conn.execute(
      "SELECT * FROM reminders WHERE sent = 0 AND scheduled_at <= NOW() ORDER BY scheduled_at ASC"
    );

    for (const r of rows) {
      try {
        const mailOptions = {
          from: process.env.EMAIL_FROM || process.env.SMTP_USER,
          to: r.to_email,
          subject: r.title || 'Reminder',
          text: r.message || `This is your reminder scheduled at ${r.scheduled_at}`
          // you can add html: '<p>...</p>' to send HTML email
        };

        await transporter.sendMail(mailOptions);
        console.log('Sent reminder:', r.id, r.to_email);

        // Mark as sent
        await conn.execute('UPDATE reminders SET sent = 1 WHERE id = ?', [r.id]);
      } catch (mailErr) {
        console.error('Failed to send reminder', r.id, mailErr.message);
        // Optionally implement retry logic or save error
      }
    }

    conn.release();
  } catch (err) {
    console.error('Scheduler error:', err);
  }
});

// Start server
app.listen(PORT, () => console.log(`Server listening on port ${PORT}`));
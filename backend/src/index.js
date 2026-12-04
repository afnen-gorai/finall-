require('dotenv').config({ path: '../.env' });
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('./db');

const app = express();
app.use(cors());
app.use(express.json());

app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));

app.post('/api/register', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'email et password requis' });
  const hash = await bcrypt.hash(password, 10);
  try {
    await db.query('INSERT INTO users (email, password_hash) VALUES (?, ?)', [email, hash]);
    res.status(201).json({ message: 'compte créé' });
  } catch (e) { res.status(409).json({ error: 'email déjà utilisé' }); }
});

app.post('/api/login', async (req, res) => {
  const { email, password } = req.body;
  const [rows] = await db.query('SELECT * FROM users WHERE email = ?', [email]);
  if (!rows[0] || !(await bcrypt.compare(password, rows[0].password_hash)))
    return res.status(401).json({ error: 'identifiants invalides' });
  const token = jwt.sign({ id: rows[0].id }, process.env.JWT_SECRET, { expiresIn: '2h' });
  res.json({ token });
});

app.listen(process.env.PORT || 5000, () => console.log('API sur le port', process.env.PORT || 5000));

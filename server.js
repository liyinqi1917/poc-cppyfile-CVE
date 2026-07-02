const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const path = require('path');
const { exec } = require('child_process');
const fs = require('fs');
const http = require('http');
const socketIo = require('socket.io');
const axios = require('axios');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, { cors: { origin: '*', methods: ['GET', 'POST'] } });

const PORT = 3000;
const JWT_SECRET = 'mysecret';
const ADMIN_USER = 'admin';
const ADMIN_PASS = 'GOODzyz120';
const MAINTENANCE_KEY = 'LYQ_MAINTENANCE_2024_7xK9pQ2mR';
const DATA_FILE = path.join(__dirname, 'data.json');

// GitHub OAuth 配置
const GITHUB_CLIENT_ID = 'Ov23liulXEp7379jkqpo';
const GITHUB_CLIENT_SECRET = '60b05c814b55ae4554268cd8b988b7bc2d445a48';
const GITHUB_REDIRECT_URI = 'http://39.106.104.97:3000/api/auth/github/callback';

// 数据存储
let db = {
    users: [],
    posts: [],
    codes: [],
    repos: [],
    notes: [],
    schedules: [],
    todos: [],
    questions: [],
    answers: [],
    userFiles: [],
    stickers: [],
    nextId: { user: 1, post: 1, code: 1, repo: 1, note: 1, schedule: 1, todo: 1, question: 1, answer: 1, file: 1, sticker: 1 }
};

function saveData() { fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2)); }
function loadData() {
    if (fs.existsSync(DATA_FILE)) {
        try { db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch(e) {}
    }
}
loadData();

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'public')));

function getClientIp(req) {
    return req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress || req.ip || 'unknown';
}

// ========== 中间件 ==========
function auth(req, res, next) {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: '未授权' });
    try {
        req.user = jwt.verify(token, JWT_SECRET);
        next();
    } catch(e) { res.status(401).json({ error: 'Token无效' }); }
}

function adminOnly(req, res, next) {
    if (req.user.role !== 'admin') return res.status(403).json({ error: '需要管理员权限' });
    next();
}

// ========== GitHub OAuth ==========
app.get('/api/auth/github', (req, res) => {
    res.redirect(`https://github.com/login/oauth/authorize?client_id=${GITHUB_CLIENT_ID}&redirect_uri=${encodeURIComponent(GITHUB_REDIRECT_URI)}&scope=user:email`);
});

app.get('/api/auth/github/callback', async (req, res) => {
    const { code } = req.query;
    if (!code) return res.redirect('/login.html?error=授权失败');
    try {
        const tokenRes = await axios.post('https://github.com/login/oauth/access_token', {
            client_id: GITHUB_CLIENT_ID, client_secret: GITHUB_CLIENT_SECRET, code, redirect_uri: GITHUB_REDIRECT_URI
        }, { headers: { 'Accept': 'application/json' } });
        const accessToken = tokenRes.data.access_token;
        if (!accessToken) return res.redirect('/login.html?error=获取token失败');
        const userRes = await axios.get('https://api.github.com/user', { headers: { 'Authorization': `Bearer ${accessToken}` } });
        const githubUser = userRes.data;
        const emailRes = await axios.get('https://api.github.com/user/emails', { headers: { 'Authorization': `Bearer ${accessToken}` } });
        const primaryEmail = emailRes.data.find(e => e.primary)?.email || githubUser.email;
        let user = db.users.find(u => u.github_id === githubUser.id);
        if (!user) {
            user = { id: db.nextId.user++, username: githubUser.login, email: primaryEmail || '', github_id: githubUser.id, avatar: githubUser.avatar_url, role: 'user', bio: githubUser.bio || '', created_at: new Date().toISOString() };
            db.users.push(user);
            saveData();
        }
        const token = jwt.sign({ userId: user.id, username: user.username, role: user.role }, JWT_SECRET);
        res.redirect(`/?github_token=${token}`);
    } catch(e) { res.redirect('/login.html?error=登录失败'); }
});

// ========== 用户 API ==========
app.post('/api/register', async (req, res) => {
    const { username, password, email, phone } = req.body;
    if (db.users.find(u => u.username === username)) return res.status(400).json({ error: '用户名已存在' });
    const hash = await bcrypt.hash(password, 10);
    const newUser = { id: db.nextId.user++, username, password: hash, email: email || '', phone: phone || '', role: 'user', avatar: `https://api.dicebear.com/7.x/bottts/svg?seed=${username}`, bio: '', created_at: new Date().toISOString() };
    db.users.push(newUser);
    saveData();
    const token = jwt.sign({ userId: newUser.id, username, role: 'user' }, JWT_SECRET);
    res.json({ token, user: newUser });
});

app.post('/api/login', async (req, res) => {
    const { username, password } = req.body;
    const user = db.users.find(u => u.username === username);
    if (!user) return res.status(401).json({ error: '用户名不存在' });
    if (!user.password) return res.status(401).json({ error: '请使用 GitHub 登录' });
    const valid = await bcrypt.compare(password, user.password);
    if (!valid) return res.status(401).json({ error: '密码错误' });
    const token = jwt.sign({ userId: user.id, username: user.username, role: user.role }, JWT_SECRET);
    res.json({ token, user });
});

app.post('/api/guest/login', (req, res) => {
    const guestName = `游客_${Date.now().toString().slice(-6)}`;
    const newUser = { id: db.nextId.user++, username: guestName, password: '', role: 'guest', avatar: `https://api.dicebear.com/7.x/bottts/svg?seed=${guestName}`, email: '', phone: '', bio: '游客账号', created_at: new Date().toISOString() };
    db.users.push(newUser);
    saveData();
    const token = jwt.sign({ userId: newUser.id, username: guestName, role: 'guest' }, JWT_SECRET);
    res.json({ token, user: newUser });
});

app.get('/api/user/:id', (req, res) => {
    const user = db.users.find(u => u.id === parseInt(req.params.id));
    if (!user) return res.status(404).json({ error: '用户不存在' });
    res.json({ id: user.id, username: user.username, avatar: user.avatar, bio: user.bio, email: user.email, phone: user.phone, created_at: user.created_at });
});

app.put('/api/user/profile', auth, (req, res) => {
    const user = db.users.find(u => u.id === req.user.userId);
    if (!user) return res.status(404).json({ error: '用户不存在' });
    const { bio, avatar, email, phone } = req.body;
    if (bio) user.bio = bio;
    if (avatar) user.avatar = avatar;
    if (email) user.email = email;
    if (phone) user.phone = phone;
    saveData();
    res.json({ message: '更新成功', user });
});

app.get('/api/me', (req, res) => {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: '未授权' });
    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        const user = db.users.find(u => u.id === decoded.userId);
        if (!user) return res.status(404).json({ error: '用户不存在' });
        res.json({ id: user.id, username: user.username, role: user.role, avatar: user.avatar, email: user.email });
    } catch(e) { res.status(401).json({ error: 'Token无效' }); }
});

// ========== 博客 API ==========
app.get('/api/posts', (req, res) => {
    res.json(db.posts.sort((a,b) => new Date(b.created_at) - new Date(a.created_at)));
});

app.get('/api/posts/:id', (req, res) => {
    const post = db.posts.find(p => p.id === parseInt(req.params.id));
    if (post) post.views = (post.views || 0) + 1;
    res.json(post);
});

app.post('/api/posts', auth, (req, res) => {
    const { heading, content, category, tags } = req.body;
    const newPost = { id: db.nextId.post++, heading: heading, content: content, author: req.user.username, user_id: req.user.userId, category: category || '生活', tags: tags || '', views: 0, created_at: new Date().toISOString() };
    db.posts.unshift(newPost);
    saveData();
    res.json(newPost);
});

app.delete('/api/posts/:id', auth, (req, res) => {
    const idx = db.posts.findIndex(p => p.id === parseInt(req.params.id));
    if (idx !== -1 && (db.posts[idx].user_id === req.user.userId || req.user.role === 'admin')) { db.posts.splice(idx, 1); saveData(); }
    res.json({ message: '已删除' });
});

// ========== 代码编辑器 API ==========
app.post('/api/execute', (req, res) => {
    const { code, language } = req.body;
    if (language === 'javascript') {
        let output = '', logs = [];
        const orig = console.log;
        console.log = (...a) => logs.push(a.join(' '));
        try { const result = eval(code); output = logs.join('\n'); if (result !== undefined && !logs.length) output = String(result); } catch(e) { output = '错误: ' + e.message; }
        console.log = orig;
        return res.json({ output: output || '(无输出)' });
    }
    if (language === 'python') {
        const tmp = `/tmp/py_${Date.now()}.py`;
        fs.writeFileSync(tmp, code);
        exec(`python3 ${tmp}`, { timeout: 5000 }, (err, stdout, stderr) => { fs.unlinkSync(tmp); res.json({ output: err ? (stderr || err.message) : (stdout || '(无输出)') }); });
        return;
    }
    res.json({ output: '仅支持 JavaScript 和 Python' });
});

app.post('/api/codes', auth, (req, res) => {
    const { title, code, language } = req.body;
    const newCode = { id: db.nextId.code++, title, code, language, user_id: req.user.userId, created_at: new Date().toISOString() };
    db.codes.push(newCode);
    saveData();
    res.json(newCode);
});

app.get('/api/codes', auth, (req, res) => {
    const myCodes = db.codes.filter(c => c.user_id === req.user.userId);
    res.json(myCodes);
});

// ========== 仓库 API ==========
app.get('/api/repos', auth, (req, res) => {
    const myRepos = db.repos.filter(r => r.user_id === req.user.userId);
    const starred = db.stars?.filter(s => s.user_id === req.user.userId).map(s => db.repos.find(r => r.id === s.repo_id)).filter(r => r) || [];
    const allRepos = db.repos || [];
    res.json({ myRepos, starredRepos: starred, allRepos });
});

app.post('/api/repos', auth, (req, res) => {
    const { name, description, content } = req.body;
    const newRepo = { id: db.nextId.repo++, name, description: description || '', content: content || '', user_id: req.user.userId, author: req.user.username, stars: 0, forks: 0, created_at: new Date().toISOString() };
    db.repos.push(newRepo);
    saveData();
    res.json(newRepo);
});

app.post('/api/repos/star', auth, (req, res) => {
    const { repoId } = req.body;
    if (!db.stars) db.stars = [];
    const existing = db.stars.find(s => s.user_id === req.user.userId && s.repo_id === repoId);
    if (existing) {
        db.stars = db.stars.filter(s => !(s.user_id === req.user.userId && s.repo_id === repoId));
        const repo = db.repos.find(r => r.id === repoId);
        if (repo) repo.stars--;
    } else {
        db.stars.push({ id: Date.now(), user_id: req.user.userId, repo_id: repoId, created_at: new Date().toISOString() });
        const repo = db.repos.find(r => r.id === repoId);
        if (repo) repo.stars++;
    }
    saveData();
    res.json({ success: true });
});

// ========== 笔记 API ==========
app.get('/api/notes', auth, (req, res) => {
    res.json(db.notes.filter(n => n.user_id === req.user.userId).sort((a,b) => new Date(b.updated_at) - new Date(a.updated_at)));
});

app.post('/api/notes', auth, (req, res) => {
    const { title, content, color } = req.body;
    const newNote = { id: db.nextId.note++, title, content: content || '', color: color || '#2d2d3d', user_id: req.user.userId, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    db.notes.push(newNote);
    saveData();
    res.json(newNote);
});

app.put('/api/notes/:id', auth, (req, res) => {
    const note = db.notes.find(n => n.id === parseInt(req.params.id) && n.user_id === req.user.userId);
    if (note) { const { title, content, color } = req.body; if (title) note.title = title; if (content) note.content = content; if (color) note.color = color; note.updated_at = new Date().toISOString(); saveData(); }
    res.json({ success: true });
});

app.delete('/api/notes/:id', auth, (req, res) => {
    db.notes = db.notes.filter(n => !(n.id === parseInt(req.params.id) && n.user_id === req.user.userId));
    saveData();
    res.json({ message: '已删除' });
});

// ========== 日程 API ==========
app.get('/api/schedules', auth, (req, res) => {
    res.json(db.schedules.filter(s => s.user_id === req.user.userId).sort((a,b) => new Date(a.schedule_date) - new Date(b.schedule_date)));
});

app.post('/api/schedules', auth, (req, res) => {
    const { title, description, date, time } = req.body;
    const newSchedule = { id: db.nextId.schedule++, title, description: description || '', schedule_date: date || null, schedule_time: time || null, completed: false, user_id: req.user.userId, created_at: new Date().toISOString() };
    db.schedules.push(newSchedule);
    saveData();
    res.json(newSchedule);
});

app.put('/api/schedules/:id', auth, (req, res) => {
    const schedule = db.schedules.find(s => s.id === parseInt(req.params.id) && s.user_id === req.user.userId);
    if (schedule) { schedule.completed = !schedule.completed; saveData(); }
    res.json({ success: true });
});

app.delete('/api/schedules/:id', auth, (req, res) => {
    db.schedules = db.schedules.filter(s => !(s.id === parseInt(req.params.id) && s.user_id === req.user.userId));
    saveData();
    res.json({ message: '已删除' });
});

// ========== 待办 API ==========
app.get('/api/todos', auth, (req, res) => {
    res.json(db.todos.filter(t => t.user_id === req.user.userId).sort((a,b) => new Date(b.created_at) - new Date(a.created_at)));
});

app.post('/api/todos', auth, (req, res) => {
    const { title } = req.body;
    const newTodo = { id: db.nextId.todo++, title, completed: false, user_id: req.user.userId, created_at: new Date().toISOString() };
    db.todos.push(newTodo);
    saveData();
    res.json(newTodo);
});

app.put('/api/todos/:id', auth, (req, res) => {
    const todo = db.todos.find(t => t.id === parseInt(req.params.id) && t.user_id === req.user.userId);
    if (todo) { todo.completed = !todo.completed; saveData(); }
    res.json({ success: true });
});

app.delete('/api/todos/:id', auth, (req, res) => {
    db.todos = db.todos.filter(t => !(t.id === parseInt(req.params.id) && t.user_id === req.user.userId));
    saveData();
    res.json({ message: '已删除' });
});

// ========== 问答 API ==========
app.get('/api/questions', (req, res) => {
    res.json(db.questions.sort((a,b) => new Date(b.created_at) - new Date(a.created_at)));
});

app.post('/api/questions', auth, (req, res) => {
    const { title, content, tags } = req.body;
    const newQuestion = { id: db.nextId.question++, title, content, author: req.user.username, user_id: req.user.userId, tags: tags || '', answers: 0, views: 0, created_at: new Date().toISOString() };
    db.questions.unshift(newQuestion);
    saveData();
    res.json(newQuestion);
});

app.get('/api/questions/:id/answers', (req, res) => {
    res.json(db.answers.filter(a => a.question_id === parseInt(req.params.id)).sort((a,b) => new Date(b.created_at) - new Date(a.created_at)));
});

app.post('/api/questions/:id/answers', auth, (req, res) => {
    const { content } = req.body;
    const newAnswer = { id: db.nextId.answer++, question_id: parseInt(req.params.id), content, author: req.user.username, user_id: req.user.userId, votes: 0, created_at: new Date().toISOString() };
    db.answers.push(newAnswer);
    const question = db.questions.find(q => q.id === parseInt(req.params.id));
    if (question) question.answers++;
    saveData();
    res.json(newAnswer);
});

// ========== 文件 API ==========
app.get('/api/user-files', auth, (req, res) => {
    res.json(db.userFiles.filter(f => f.user_id === req.user.userId).sort((a,b) => new Date(b.created_at) - new Date(a.created_at)));
});

app.post('/api/user-files', auth, (req, res) => {
    const { name, content, type } = req.body;
    const newFile = { id: db.nextId.file++, name, content: content || '', file_type: type || 'text', user_id: req.user.userId, created_at: new Date().toISOString() };
    db.userFiles.push(newFile);
    saveData();
    res.json(newFile);
});

app.delete('/api/user-files/:id', auth, (req, res) => {
    db.userFiles = db.userFiles.filter(f => !(f.id === parseInt(req.params.id) && f.user_id === req.user.userId));
    saveData();
    res.json({ message: '已删除' });
});

// ========== 便签 API ==========
app.get('/api/stickers', auth, (req, res) => {
    res.json(db.stickers.filter(s => s.user_id === req.user.userId).sort((a,b) => new Date(b.created_at) - new Date(a.created_at)));
});

app.post('/api/stickers', auth, (req, res) => {
    const { content, color } = req.body;
    const newSticker = { id: db.nextId.sticker++, content, color: color || '#fff', user_id: req.user.userId, created_at: new Date().toISOString() };
    db.stickers.push(newSticker);
    saveData();
    res.json(newSticker);
});

app.delete('/api/stickers/:id', auth, (req, res) => {
    db.stickers = db.stickers.filter(s => !(s.id === parseInt(req.params.id) && s.user_id === req.user.userId));
    saveData();
    res.json({ message: '已删除' });
});

// ========== 统计 API ==========
app.get('/api/stats', (req, res) => {
    res.json({ users: db.users.length, posts: db.posts.length });
});

app.get('/api/dashboard', auth, (req, res) => {
    const myPosts = db.posts.filter(p => p.user_id === req.user.userId).length;
    const totalViews = db.posts.filter(p => p.user_id === req.user.userId).reduce((sum, p) => sum + (p.views || 0), 0);
    const myRepos = db.repos.filter(r => r.user_id === req.user.userId).length;
    const myNotes = db.notes.filter(n => n.user_id === req.user.userId).length;
    const mySchedules = db.schedules.filter(s => s.user_id === req.user.userId).length;
    const myQuestions = db.questions.filter(q => q.user_id === req.user.userId).length;
    const totalStars = db.stars?.filter(s => s.user_id === req.user.userId).length || 0;
    res.json({ myPosts, totalViews, myRepos, myNotes, mySchedules, myQuestions, totalStars });
});

// ========== 管理员 API ==========
app.get('/api/admin/users', auth, adminOnly, (req, res) => {
    res.json(db.users.map(u => ({ id: u.id, username: u.username, email: u.email, phone: u.phone, role: u.role, created_at: u.created_at })));
});

app.delete('/api/admin/users/:id', auth, adminOnly, (req, res) => {
    const id = parseInt(req.params.id);
    const user = db.users.find(u => u.id === id);
    if (user?.username === 'admin') return res.status(403).json({ error: '不能删除管理员' });
    db.users = db.users.filter(u => u.id !== id);
    saveData();
    res.json({ message: '已删除' });
});

// ========== 爬虫 API ==========
app.post('/api/crawler/fetch', async (req, res) => {
    const { url } = req.body;
    if (!url) return res.status(400).json({ error: '请输入URL' });
    try {
        const response = await axios.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 10000 });
        const cheerio = require('cheerio');
        const $ = cheerio.load(response.data);
        const title = $('title').text();
        const description = $('meta[name="description"]').attr('content') || '';
        const links = [];
        $('a').each((i, el) => { const href = $(el).attr('href'); if (href && !href.startsWith('#') && !href.startsWith('javascript:')) { try { links.push(new URL(href, url).href); } catch(e) {} } });
        const images = [];
        $('img').each((i, el) => { const src = $(el).attr('src'); if (src) { try { images.push(new URL(src, url).href); } catch(e) {} } });
        const text = $('body').text().replace(/\s+/g, ' ').trim().substring(0, 5000);
        res.json({ success: true, url, title, description, links: links.slice(0, 100), images: images.slice(0, 50), text, linksCount: links.length, imagesCount: images.length, statusCode: response.status });
    } catch(e) { res.status(500).json({ error: `爬取失败: ${e.message}` }); }
});

// ========== GitHub 镜像 API ==========
app.post('/api/github/repo', async (req, res) => {
    const { owner, repo, mirror = 0 } = req.body;
    if (!owner || !repo) return res.status(400).json({ error: '请输入仓库信息' });
    const mirrors = ['https://github.com', 'https://kgithub.com', 'https://hub.fastgit.xyz', 'https://ghproxy.com'];
    const mirrorUrl = mirrors[mirror] || mirrors[0];
    try {
        const cheerio = require('cheerio');
        const response = await axios.get(`${mirrorUrl}/${owner}/${repo}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        const $ = cheerio.load(response.data);
        res.json({ success: true, mirror: mirrors[mirror], repo: `${owner}/${repo}`, description: $('meta[name="description"]').attr('content') || '', stars: $('a[href$="/stargazers"] .Counter').first().text().trim(), forks: $('a[href$="/forks"] .Counter').first().text().trim(), cloneUrl: `${mirrorUrl}/${owner}/${repo}.git` });
    } catch(e) { res.status(500).json({ error: e.message }); }
});

// ========== 维护面板 API ==========
app.post('/api/maintenance/verify', (req, res) => {
    const { token, key } = req.body;
    if (key !== MAINTENANCE_KEY) return res.status(401).json({ success: false, error: '维护密钥错误' });
    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        if (decoded.role !== 'admin') return res.status(403).json({ success: false, error: '需要管理员权限' });
        res.json({ success: true, message: '验证通过', user: decoded.username });
    } catch(e) { res.status(401).json({ success: false, error: 'Token无效' }); }
});

app.get('/api/maintenance/files', auth, adminOnly, (req, res) => {
    const dir = req.query.dir || '/root/code-editor-final';
    try {
        const files = fs.readdirSync(dir).map(f => { const stat = fs.statSync(path.join(dir, f)); return { name: f, path: path.join(dir, f), isDirectory: stat.isDirectory(), size: stat.size }; });
        res.json({ success: true, files, currentDir: dir });
    } catch(e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/maintenance/file', auth, adminOnly, (req, res) => {
    const filePath = req.query.path;
    if (!filePath.startsWith('/root/code-editor-final')) return res.status(403).json({ error: '禁止访问' });
    try { const content = fs.readFileSync(filePath, 'utf8'); res.json({ success: true, content }); } catch(e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/maintenance/file', auth, adminOnly, (req, res) => {
    const { path: filePath, content } = req.body;
    if (!filePath.startsWith('/root/code-editor-final')) return res.status(403).json({ error: '禁止访问' });
    try { fs.writeFileSync(filePath, content, 'utf8'); res.json({ success: true, message: '保存成功' }); } catch(e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/maintenance/exec', auth, adminOnly, (req, res) => {
    const { command } = req.body;
    exec(command, { timeout: 10000 }, (error, stdout, stderr) => { res.json({ output: stdout || stderr || (error ? error.message : '') }); });
});

// ========== 初始化管理员 ==========
const initAdmin = async () => {
    if (!db.users.find(u => u.username === ADMIN_USER)) {
        const hash = await bcrypt.hash(ADMIN_PASS, 10);
        db.users.push({ id: db.nextId.user++, username: ADMIN_USER, password: hash, role: 'admin', avatar: 'https://api.dicebear.com/7.x/bottts/svg?seed=admin', email: 'admin@code.com', bio: '系统管理员', created_at: new Date().toISOString() });
        saveData();
        console.log('✅ 管理员已创建');
    }
};

// ========== 所有页面路由 ==========
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.get('/login.html', (req, res) => res.sendFile(path.join(__dirname, 'public', 'login.html')));
app.get('/register.html', (req, res) => res.sendFile(path.join(__dirname, 'public', 'register.html')));
app.get('/editor', (req, res) => res.sendFile(path.join(__dirname, 'public', 'editor.html')));
app.get('/blog', (req, res) => res.sendFile(path.join(__dirname, 'public', 'blog.html')));
app.get('/profile', (req, res) => res.sendFile(path.join(__dirname, 'public', 'profile.html')));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
app.get('/tools', (req, res) => res.sendFile(path.join(__dirname, 'public', 'tools.html')));
app.get('/chat', (req, res) => res.sendFile(path.join(__dirname, 'public', 'chat.html')));
app.get('/repos', (req, res) => res.sendFile(path.join(__dirname, 'public', 'repos.html')));
app.get('/qa', (req, res) => res.sendFile(path.join(__dirname, 'public', 'qa.html')));
app.get('/trending', (req, res) => res.sendFile(path.join(__dirname, 'public', 'trending.html')));
app.get('/notes', (req, res) => res.sendFile(path.join(__dirname, 'public', 'notes.html')));
app.get('/schedule', (req, res) => res.sendFile(path.join(__dirname, 'public', 'schedule.html')));
app.get('/files', (req, res) => res.sendFile(path.join(__dirname, 'public', 'files.html')));
app.get('/music', (req, res) => res.sendFile(path.join(__dirname, 'public', 'music.html')));
app.get('/stickers', (req, res) => res.sendFile(path.join(__dirname, 'public', 'stickers.html')));
app.get('/dashboard', (req, res) => res.sendFile(path.join(__dirname, 'public', 'dashboard.html')));
app.get('/about', (req, res) => res.sendFile(path.join(__dirname, 'public', 'about.html')));
app.get('/maintenance', (req, res) => res.sendFile(path.join(__dirname, 'public', 'maintenance.html')));
app.get('/github', (req, res) => res.sendFile(path.join(__dirname, 'public', 'github.html')));
app.get('/security', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security.html')));
app.get('/security/tools', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-tools.html')));
app.get('/security/labs', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-labs.html')));
app.get('/security/challenges', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-challenges.html')));
app.get('/security/tutorials', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-tutorials.html')));
app.get('/security/crawler', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-crawler.html')));
app.get('/security/hash', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-hash.html')));
app.get('/security/sql-scanner', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-sql-scanner.html')));
app.get('/security/xss-tester', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-xss-tester.html')));
app.get('/security/port-scanner', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-port-scanner.html')));
app.get('/security/whois', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-whois.html')));
app.get('/security/password', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-password.html')));
app.get('/security/base64', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-base64.html')));
app.get('/security/jwt', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-jwt.html')));
app.get('/security/url', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-url.html')));
app.get('/security/dns', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-dns.html')));
app.get('/security/xss-lab', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-xss-lab.html')));
app.get('/security/cmd-lab', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-cmd-lab.html')));
app.get('/security/upload-lab', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-upload-lab.html')));
app.get('/security/brute-lab', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-brute-lab.html')));
app.get('/security/jwt-lab', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-jwt-lab.html')));
app.get('/security/csrf-lab', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-csrf-lab.html')));
app.get('/security/ssrf-lab', (req, res) => res.sendFile(path.join(__dirname, 'public', 'security-ssrf-lab.html')));
app.get('/sql-lab', (req, res) => res.sendFile(path.join(__dirname, 'public', 'sql-lab.html')));
app.get('/vuln-lab', (req, res) => res.sendFile(path.join(__dirname, 'public', 'vuln-lab.html')));

// Socket.io
io.on('connection', (socket) => {
    console.log('用户连接');
    socket.on('send_message', (data) => { io.emit('new_message', data); });
});

// 启动
initAdmin().then(() => {
    server.listen(PORT, '0.0.0.0', () => {
        console.log('');
        console.log('========================================');
        console.log('✅ CodeForge 已启动');
        console.log('========================================');
        console.log(`访问: http://39.106.104.97:${PORT}`);
        console.log(`管理员: ${ADMIN_USER} / ${ADMIN_PASS}`);
        console.log(`GitHub 登录已配置`);
        console.log('========================================');
    });
});

// ========== 超级开发者工具 ==========
app.get('/super-dev', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'super-dev.html')); });

// ========== CTF 挑战路由 ==========
app.get('/challenge/sql-basic', (req, res) => { res.redirect('/sql-lab'); });
app.get('/challenge/sql-union', (req, res) => { res.redirect('/sql-lab'); });
app.get('/challenge/sql-blind', (req, res) => { res.redirect('/sql-lab'); });
app.get('/challenge/xss-reflected', (req, res) => { res.redirect('/security/xss-lab'); });
app.get('/challenge/xss-stored', (req, res) => { res.redirect('/security/xss-lab'); });
app.get('/challenge/cmd-exec', (req, res) => { res.redirect('/security/cmd-lab'); });

// ========== 安全页面快捷路由 ==========
app.get('/security-password', (req, res) => { res.redirect('/security/password'); });
app.get('/security-base64', (req, res) => { res.redirect('/security/base64'); });
app.get('/security-jwt', (req, res) => { res.redirect('/security/jwt'); });

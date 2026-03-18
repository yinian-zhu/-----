const express = require('express');
const puppeteer = require('puppeteer');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 3000;

// 中间件
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

// 初始化数据库
const dbPath = path.join(__dirname, 'scraped_content.db');
const db = new sqlite3.Database(dbPath);

// 创建表（如果不存在）
db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS scraped_content (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    url TEXT NOT NULL,
    title TEXT,
    content TEXT,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
});

// 网页抓取API端点
app.post('/scrape', async (req, res) => {
  const { url, contentType } = req.body;
  
  if (!url) {
    return res.status(400).json({ error: 'URL is required' });
  }
  
  let browser;
  try {
    // 启动Puppeteer
    browser = await puppeteer.launch({ 
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
    
    const page = await browser.newPage();
    
    // 设置用户代理
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36');
    
    // 导航到URL
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });
    
    let title, content;
    
    // 根据内容类型提取不同内容
    if (contentType === 'title') {
      title = await page.title();
      content = title;
    } else if (contentType === 'text') {
      title = await page.title();
      content = await page.evaluate(() => {
        // 提取页面文本内容
        const bodyText = document.body.innerText;
        // 清理和格式化文本
        return bodyText.replace(/\s+/g, ' ').trim().substring(0, 5000);
      });
    } else { // full content
      title = await page.title();
      content = await page.evaluate(() => {
        // 提取HTML内容，但移除脚本和样式
        const clone = document.cloneNode(true);
        const scripts = clone.querySelectorAll('script, style, link, meta, noscript');
        scripts.forEach(el => el.remove());
        return clone.documentElement.outerHTML;
      });
    }
    
    // 返回抓取结果
    res.json({
      url: url,
      title: title,
      content: content,
      length: content.length,
      timestamp: new Date().toLocaleString()
    });
    
  } catch (error) {
    console.error('Scraping error:', error);
    res.status(500).json({ error: 'Failed to scrape the website: ' + error.message });
  } finally {
    if (browser) {
      await browser.close();
    }
  }
});

// 保存抓取内容到数据库
app.post('/records', (req, res) => {
  const { url, title, content } = req.body;
  
  if (!url || !content) {
    return res.status(400).json({ error: 'URL and content are required' });
  }
  
  const stmt = db.prepare('INSERT INTO scraped_content (url, title, content) VALUES (?, ?, ?)');
  stmt.run(url, title, content, function(err) {
    if (err) {
      console.error('Database error:', err);
      return res.status(500).json({ error: 'Failed to save to database' });
    }
    
    res.json({
      id: this.lastID,
      message: 'Record saved successfully'
    });
  });
  
  stmt.finalize();
});

// 获取所有抓取记录的API端点
app.get('/records', (req, res) => {
  db.all('SELECT * FROM scraped_content ORDER BY timestamp DESC', (err, rows) => {
    if (err) {
      console.error('Database error:', err);
      return res.status(500).json({ error: 'Failed to fetch records' });
    }
    
    res.json(rows.map(row => ({
      id: row.id,
      url: row.url,
      title: row.title,
      content: row.content,
      length: row.content ? row.content.length : 0,
      timestamp: row.timestamp
    })));
  });
});

// 获取单个记录
app.get('/records/:id', (req, res) => {
  const id = req.params.id;
  
  db.get('SELECT * FROM scraped_content WHERE id = ?', id, (err, row) => {
    if (err) {
      console.error('Database error:', err);
      return res.status(500).json({ error: 'Failed to fetch record' });
    }
    
    if (!row) {
      return res.status(404).json({ error: 'Record not found' });
    }
    
    res.json({
      id: row.id,
      url: row.url,
      title: row.title,
      content: row.content,
      length: row.content ? row.content.length : 0,
      timestamp: row.timestamp
    });
  });
});

// 删除记录的API端点
app.delete('/records/:id', (req, res) => {
  const id = req.params.id;
  
  db.run('DELETE FROM scraped_content WHERE id = ?', id, function(err) {
    if (err) {
      console.error('Database error:', err);
      return res.status(500).json({ error: 'Failed to delete record' });
    }
    
    if (this.changes === 0) {
      return res.status(404).json({ error: 'Record not found' });
    }
    
    res.json({ message: 'Record deleted successfully' });
  });
});

// 提供前端页面
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// 启动服务器
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
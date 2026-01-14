const express = require('express');
const { Client } = require('pg');
const { exec } = require('child_process');
const bodyParser = require('body-parser');
const path = require('path');
const fs = require('fs');

const app = express();
app.use(bodyParser.json());
app.use(express.static('.'));

// --- 日志核心功能 ---
const LOG_FILE = path.join(__dirname, 'app.log');

// 辅助函数：写入日志
const writeLog = (type, message) => {
    const time = new Date().toLocaleString('zh-CN', { hour12: false }); // 2026/1/13 10:00:00
    const logLine = `[${time}] [${type}] ${message}\n`;

    // 追加写入文件
    fs.appendFile(LOG_FILE, logLine, (err) => {
        if (err) console.error("写入日志失败:", err);
    });
    console.log(logLine.trim()); // 同时打印到控制台
};

// API: 前端主动上报日志 (设置路径、添加数据源)
app.post('/api/logs/write', (req, res) => {
    const { type, message } = req.body;
    writeLog(type, message);
    res.json({ success: true });
});

// API: 读取所有日志
app.get('/api/logs/read', (req, res) => {
    if (!fs.existsSync(LOG_FILE)) {
        return res.json({ success: true, content: "暂无日志记录..." });
    }
    fs.readFile(LOG_FILE, 'utf8', (err, data) => {
        if (err) return res.json({ success: false, message: err.message });
        res.json({ success: true, content: data });
    });
});

// --- 新增：Bin 目录有效性检测 ---
app.post('/api/check-bin', (req, res) => {
    const { binPath } = req.body;
    // 根据系统判断可执行文件后缀
    const isWin = process.platform === 'win32';
    const dumpExe = isWin ? 'pg_dump.exe' : 'pg_dump';
    const psqlExe = isWin ? 'psql.exe' : 'psql';

    const dumpPath = path.join(binPath, dumpExe);
    const psqlPath = path.join(binPath, psqlExe);

    if (fs.existsSync(dumpPath) && fs.existsSync(psqlPath)) {
        res.json({ success: true, message: "路径有效" });
    } else {
        res.json({ success: false, message: `未找到 ${dumpExe} 或 ${psqlExe}，请检查路径` });
    }
});

// 新增：清空日志接口
app.post('/api/logs/clear', (req, res) => {
    //而在写入空字符串来清空文件
    fs.writeFile(LOG_FILE, '', (err) => {
        if (err) {
            console.error("清空日志失败:", err);
            return res.json({ success: false, message: "清空失败" });
        }
        writeLog('系统', '日志已由用户手动清空'); // 清空后记录一条新日志
        res.json({ success: true, message: "日志已清空" });
    });
});

// --- 数据库相关功能 ---

const getClient = (config, dbName = 'postgres') => {
    return new Client({
        host: config.host,
        port: config.port,
        user: config.user,
        password: config.password,
        database: dbName
    });
};

app.post('/api/test-conn', async (req, res) => {
    const client = getClient(req.body);
    try {
        await client.connect();
        res.json({ success: true, message: "连接成功" });
    } catch (err) {
        res.json({ success: false, message: err.message });
    } finally {
        await client.end().catch(() => {});
    }
});

app.post('/api/list-dbs', async (req, res) => {
    const client = getClient(req.body);
    try {
        await client.connect();
        const result = await client.query("SELECT datname FROM pg_database WHERE datistemplate = false AND datname != 'postgres'");
        res.json({ success: true, dbs: result.rows.map(r => r.datname) });
    } catch (err) {
        res.json({ success: false, message: err.message });
    } finally {
        await client.end().catch(() => {});
    }
});

app.post('/api/check-target', async (req, res) => {
    const { targetConfig, dbName } = req.body;
    const client = getClient(targetConfig);
    try {
        await client.connect();
        const resDb = await client.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [dbName]);
        res.json({ success: true, exists: resDb.rowCount > 0 });
    } catch (err) {
        res.json({ success: false, message: err.message });
    } finally {
        await client.end().catch(() => {});
    }
});

app.post('/api/drop-db', async (req, res) => {
    const { targetConfig, dbName } = req.body;
    const client = getClient(targetConfig);
    try {
        await client.connect();
        await client.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1`, [dbName]);
        await client.query(`DROP DATABASE "${dbName}"`);
        writeLog('数据同步', `目标库 [${dbName}] 已被删除 (冲突处理)`);
        res.json({ success: true });
    } catch (err) {
        writeLog('错误', `删除库 [${dbName}] 失败: ${err.message}`);
        res.json({ success: false, message: err.message });
    } finally {
        await client.end().catch(() => {});
    }
});

app.post('/api/create-db', async (req, res) => {
    const { targetConfig, dbName } = req.body;
    const client = getClient(targetConfig);
    try {
        await client.connect();
        await client.query(`CREATE DATABASE "${dbName}"`);
        writeLog('数据同步', `目标库 [${dbName}] 创建成功`);
        res.json({ success: true });
    } catch (err) {
        writeLog('错误', `创建库 [${dbName}] 失败: ${err.message}`);
        res.json({ success: false, message: err.message });
    } finally {
        await client.end().catch(() => {});
    }
});

app.post('/api/sync', (req, res) => {
    const { binPath, source, target, sourceDb, targetDb } = req.body;
    const pg_dump = `"${path.join(binPath, 'pg_dump.exe')}"`;
    const psql = `"${path.join(binPath, 'psql.exe')}"`;

    const sourceUrl = `postgresql://${source.user}:${source.password}@${source.host}:${source.port}/${sourceDb}`;
    const targetUrl = `postgresql://${target.user}:${target.password}@${target.host}:${target.port}/${targetDb}`;

    const command = `${pg_dump} -d "${sourceUrl}" | ${psql} -d "${targetUrl}"`;

    writeLog('数据同步', `开始同步任务: ${sourceDb} -> ${targetDb}`);

    exec(command, { maxBuffer: 1024 * 1024 * 100 }, (error, stdout, stderr) => {
        if (error) {
            writeLog('错误', `同步失败 [${sourceDb}]: ${error.message}`);
            return res.json({ success: false, message: error.message });
        }
        writeLog('数据同步', `同步完成: ${sourceDb} -> ${targetDb}`);
        res.json({ success: true, message: "同步完成" });
    });
});

app.listen(3000, () => {
    console.log('Server V5 running at http://localhost:3000');
    writeLog('系统', '服务启动');
});

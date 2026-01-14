const express = require('express');
const { Client } = require('pg');
const { spawn } = require('child_process');
const { Transform } = require('stream'); // 🔥 新增：引入流转换工具
const bodyParser = require('body-parser');
const path = require('path');
const fs = require('fs');

const app = express();
app.use(bodyParser.json());
app.use(express.static('.'));

// --- 日志核心功能 ---
const LOG_FILE = path.join(__dirname, 'app.log');

const writeLog = (type, message) => {
    const time = new Date().toLocaleString('zh-CN', { hour12: false });
    // 移除换行符，防止日志格式错乱
    const cleanMsg = message.replace(/\n/g, ' ').substring(0, 200); // 限制单行长度
    const logLine = `[${time}] [${type}] ${cleanMsg}\n`;

    fs.appendFile(LOG_FILE, logLine, (err) => {
        if (err) console.error("写入日志失败:", err);
    });
    if (type !== '系统' && type !== '执行细节') console.log(logLine.trim());
};

// API: 前端上报日志
app.post('/api/logs/write', (req, res) => {
    writeLog(req.body.type, req.body.message);
    res.json({ success: true });
});

// API: 读取日志
app.get('/api/logs/read', (req, res) => {
    if (!fs.existsSync(LOG_FILE)) return res.json({ success: true, content: "暂无日志..." });
    fs.readFile(LOG_FILE, 'utf8', (err, data) => {
        if (err) return res.json({ success: false, message: err.message });
        res.json({ success: true, content: data });
    });
});

// API: 清空日志
app.post('/api/logs/clear', (req, res) => {
    fs.writeFile(LOG_FILE, '', (err) => {
        writeLog('系统', '日志已清空');
        res.json({ success: true });
    });
});

// 工具函数：路径处理
const getBinPath = (basePath, type) => {
    const isWin = process.platform === 'win32';
    return path.join(basePath, type + (isWin ? '.exe' : ''));
};

// API: Check Bin
app.post('/api/check-bin', (req, res) => {
    const { binPath } = req.body;
    const dumpPath = getBinPath(binPath, 'pg_dump');
    if (fs.existsSync(dumpPath)) {
        require('child_process').exec(`"${dumpPath}" --version`, (err, stdout) => {
            if (err) return res.json({ success: true, message: "路径有效 (未知版本)", version: 0 });
            const match = stdout.match(/(\d+)\.(\d+)/);
            res.json({ success: true, message: "路径有效", version: match?match[0]:"未知", major: match?parseInt(match[1]):0 });
        });
    } else {
        res.json({ success: false, message: "未找到 pg_dump" });
    }
});

// 数据库基础功能 (Test, List, Check, Drop, Create) 保持不变，为了篇幅简略省略
// 请保留你原有的: getClient, /api/test-conn, /api/list-dbs, /api/check-target, /api/drop-db, /api/create-db
// ... (此处粘贴你原有的那些数据库操作接口代码) ...
// ⬇️ 如果你没有备份，这几个接口的代码在下面补全了 ⬇️

const getClient = (config, dbName = 'postgres') => new Client({ host: config.host, port: config.port, user: config.user, password: config.password, database: dbName });

app.post('/api/test-conn', async (req, res) => {
    const client = getClient(req.body);
    try {
        await client.connect();
        const ver = await client.query("SHOW server_version_num");
        const num = parseInt(ver.rows[0].server_version_num);
        res.json({ success: true, version: `${Math.floor(num/10000)}.${Math.floor((num%10000)/100)}`, major: Math.floor(num/10000) });
    } catch (e) { res.json({ success: false, message: e.message }); } finally { client.end().catch(()=>{}); }
});

app.post('/api/list-dbs', async (req, res) => {
    const client = getClient(req.body);
    try { await client.connect(); const r = await client.query("SELECT datname FROM pg_database WHERE datistemplate=false AND datname!='postgres'"); res.json({success:true, dbs:r.rows.map(x=>x.datname)}); } catch(e){res.json({success:false, message:e.message});} finally{client.end().catch(()=>{});}
});

app.post('/api/check-target', async (req, res) => {
    const client = getClient(req.body.targetConfig);
    try { await client.connect(); const r = await client.query("SELECT 1 FROM pg_database WHERE datname=$1", [req.body.dbName]); res.json({success:true, exists:r.rowCount>0}); } catch(e){res.json({success:false, message:e.message});} finally{client.end().catch(()=>{});}
});

app.post('/api/drop-db', async (req, res) => {
    const client = getClient(req.body.targetConfig);
    try { await client.connect(); await client.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1`,[req.body.dbName]); await client.query(`DROP DATABASE "${req.body.dbName}"`); writeLog('冲突处理',`删除库 ${req.body.dbName}`); res.json({success:true}); } catch(e){res.json({success:false,message:e.message});} finally{client.end().catch(()=>{});}
});

app.post('/api/create-db', async (req, res) => {
    const client = getClient(req.body.targetConfig);
    try { await client.connect(); await client.query(`CREATE DATABASE "${req.body.dbName}"`); writeLog('结构同步',`创建库 ${req.body.dbName}`); res.json({success:true}); } catch(e){res.json({success:false,message:e.message});} finally{client.end().catch(()=>{});}
});


// --- 🔥 核心升级：带日志监控的同步接口 ---
app.post('/api/sync', (req, res) => {
    const { binPath, source, target, sourceDb, targetDb } = req.body;
    const pgDumpPath = getBinPath(binPath, 'pg_dump');
    const psqlPath = getBinPath(binPath, 'psql');
    const displayCommand = `pg_dump ... | psql ...`; // 简略显示

    writeLog('数据同步', `🚀 启动: ${sourceDb} -> ${targetDb}`);

    // 1. 启动导出
    const dumpProcess = spawn(pgDumpPath, [
        '-h', source.host, '-p', String(source.port||5432), '-U', source.user, '-d', sourceDb,
        '--no-owner', '--no-acl'
    ], { env: { ...process.env, PGPASSWORD: source.password } });

    // 2. 启动导入
    const restoreProcess = spawn(psqlPath, [
        '-h', target.host, '-p', String(target.port||5432), '-U', target.user, '-d', targetDb
    ], { env: { ...process.env, PGPASSWORD: target.password } });

    // --- 🔥 关键点：创建一个"中间人"流来分析 SQL ---
    const sqlMonitor = new Transform({
        transform(chunk, encoding, callback) {
            const sqlChunk = chunk.toString();

            // 简单按行分割 (并不完美，但足以捕捉大多数 DDL)
            const lines = sqlChunk.split('\n');

            lines.forEach(line => {
                const l = line.trim();
                // 🔍 过滤我们关心的操作：建表、建序列、建视图、建索引
                if (l.startsWith('CREATE TABLE')) {
                    const tableName = l.match(/CREATE TABLE ([\w\.]+)/)?.[1] || '...';
                    writeLog('执行细节', `📦 建表: ${tableName}`);
                }
                else if (l.startsWith('CREATE SEQUENCE')) {
                    writeLog('执行细节', `🔢 序列: ${l.split(' ')[2]}`);
                }
                else if (l.startsWith('CREATE VIEW')) {
                    writeLog('执行细节', `👁️ 视图: ${l.split(' ')[2]}`);
                }
                else if (l.startsWith('CREATE INDEX')) {
                    writeLog('执行细节', `🔎 索引: ${l.split(' ')[2]}`);
                }
                else if (l.startsWith('ALTER TABLE') && l.includes('ADD CONSTRAINT')) {
                    writeLog('执行细节', `🔗 约束: ${l.split(' ')[2]}`);
                }
                else if (l.startsWith('COPY')) {
                    // COPY 通常意味着开始传输具体数据了
                    const tableName = l.split(' ')[1];
                    writeLog('执行细节', `📥 写入数据: ${tableName}`);
                }
            });

            // 必须把数据原样传递下去，否则 psql 收不到数据
            this.push(chunk);
            callback();
        }
    });

    // 3. 建立管道：Dump -> 监控器 -> Restore
    dumpProcess.stdout.pipe(sqlMonitor).pipe(restoreProcess.stdin);

    // --- 错误监控 (保持之前的双重检查逻辑) ---
    let dumpErrorLog = '', restoreErrorLog = '';
    let dumpCode = null, restoreCode = null;

    const checkDone = () => {
        if (dumpCode === null || restoreCode === null) return;
        if (dumpCode === 0 && restoreCode === 0) {
            writeLog('数据同步', `✅ 成功完成: ${targetDb}`);
            res.json({ success: true, message: "同步完成" });
        } else {
            writeLog('错误', `❌ 失败 (Dump:${dumpCode}, Restore:${restoreCode})`);
            res.json({ success: false, message: "同步失败", detailedError: dumpErrorLog + restoreErrorLog });
        }
    };

    dumpProcess.stderr.on('data', d => { dumpErrorLog += d.toString(); });
    restoreProcess.stderr.on('data', d => { restoreErrorLog += d.toString(); });

    dumpProcess.on('error', e => { writeLog('致命错误', `Dump启动失败: ${e.message}`); dumpCode=1; checkDone(); });
    restoreProcess.on('error', e => { writeLog('致命错误', `Restore启动失败: ${e.message}`); restoreCode=1; checkDone(); });

    dumpProcess.on('close', c => { dumpCode = c; checkDone(); });
    restoreProcess.on('close', c => { restoreCode = c; checkDone(); });
});

app.listen(3000, () => {
    writeLog('Pg-Sync-Expert系统', '服务启动');
    console.log('Server running at http://localhost:3000');
});

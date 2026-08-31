const express = require('express');
const { Client } = require('pg');
const { spawn } = require('child_process');
const { Transform } = require('stream');
const os = require('os');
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


// --- 🛡️ 同步接口：文件导出 + pg_restore + DEFERRABLE ---
app.post('/api/sync', (req, res) => {
    const { binPath, source, target, sourceDb, targetDb } = req.body;
    const pgDumpPath = getBinPath(binPath, 'pg_dump');
    const psqlPath = getBinPath(binPath, 'psql');
    const pgRestorePath = getBinPath(binPath, 'pg_restore');

    // 使用项目目录下的 tmp 文件夹
    const tmpDir = path.join(__dirname, 'tmp');
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

    const schemaFile = path.join(tmpDir, `schema-${Date.now()}.sql`);
    const dataFile = path.join(tmpDir, `data-${Date.now()}.dump`);

    writeLog('数据同步', `🚀 启动: ${sourceDb} -> ${targetDb}`);
    writeLog('系统', `临时目录: ${tmpDir}`);

    const dumpEnv = { ...process.env, PGPASSWORD: source.password };
    const psqlEnv = { ...process.env, PGPASSWORD: target.password };

    let attempt = 0;
    const maxRetries = 3;

    const runCmd = (cmd, args, env) => {
        return new Promise((resolve, reject) => {
            writeLog('执行监控', `执行: ${cmd.split(/[/\\]/).pop()} ${args.filter(a => a !== source.password && a !== target.password).join(' ')}`);
            const proc = spawn(cmd, args, { env });
            let errOut = '';
            proc.stderr.on('data', d => {
                errOut += d.toString();
                writeLog('执行监控', `${cmd.split(/[/\\]/).pop()} stderr: ${d.toString().trim().substring(0, 200)}`);
            });
            proc.on('close', code => code === 0 ? resolve() : reject(`Exit code ${code}: ${errOut}`));
            proc.on('error', e => reject(e.message));
        });
    };

    const doSync = async () => {
        attempt++;
        writeLog('数据同步', `📥 第 ${attempt} 次尝试...`);

        try {
            // 1. 导出结构
            writeLog('数据同步', `📤 步骤 1: 导出结构...`);
            await runCmd(pgDumpPath, [
                '-h', source.host, '-p', String(source.port||5432), '-U', source.user, '-d', sourceDb,
                '--schema-only', '--no-owner', '--no-acl', '-f', schemaFile
            ], dumpEnv);

            // 2. 修正外键为 DEFERRABLE
            writeLog('数据同步', `🔧 步骤 2: 修正外键约束...`);
            let schemaContent = fs.readFileSync(schemaFile, 'utf8');
            schemaContent = schemaContent.replace(
                /(FOREIGN KEY \(.*?\) REFERENCES .*?)\s*;/g,
                '$1 DEFERRABLE INITIALLY DEFERRED;'
            );
            fs.writeFileSync(schemaFile, schemaContent);

            // 3. 导入结构
            writeLog('数据同步', `📥 步骤 3: 导入结构...`);
            await runCmd(psqlPath, [
                '-h', target.host, '-p', String(target.port||5432), '-U', target.user, '-d', targetDb,
                '-f', schemaFile
            ], psqlEnv);

            // 4. 导出数据 (二进制 -Fc)
            writeLog('数据同步', `📤 步骤 4: 导出数据...`);
            await runCmd(pgDumpPath, [
                '-h', source.host, '-p', String(source.port||5432), '-U', source.user, '-d', sourceDb,
                '--data-only', '--no-owner', '--no-acl', '-Fc', '-f', dataFile
            ], dumpEnv);

            // 5. 导入数据 (单事务)
            writeLog('数据同步', `📥 步骤 5: 导入数据...`);
            await runCmd(pgRestorePath, [
                '-h', target.host, '-p', String(target.port||5432), '-U', target.user, '-d', targetDb,
                '--data-only', '--single-transaction', '--no-owner', dataFile
            ], psqlEnv);

            writeLog('数据同步', `✅ 同步成功完成`);
            cleanup();
            res.json({ success: true, message: '同步完成' });

        } catch (err) {
            writeLog('错误', `❌ 步骤失败: ${err.message || err}`);
            if (attempt < maxRetries) {
                writeLog('数据同步', `⏳ ${Math.min(attempt*10, 60)}秒后重试...`);
                cleanup();
                setTimeout(doSync, Math.min(attempt * 10000, 60000));
            } else {
                writeLog('错误', `❌ 同步最终失败`);
                cleanup();
                res.json({ success: false, message: '同步失败', detailedError: err.message || err });
            }
        }
    };

    const cleanup = () => {
        try { fs.unlinkSync(schemaFile); } catch(e) {}
        try { fs.unlinkSync(dataFile); } catch(e) {}
    };

    doSync();
});

app.listen(3000, () => {
    writeLog('Pg-Sync-Expert系统', '服务启动');
    console.log('Server running at http://localhost:3000');
});

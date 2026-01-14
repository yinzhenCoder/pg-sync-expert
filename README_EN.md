# 🚀 PostgreSQL Sync Expert (PG-Sync-Pro)

<p align="center">
  <img src="logo-1.png" alt="Logo" width="100" height="100">
</p>
<p align="center">
  <img src="https://img.shields.io/badge/build-passing-brightgreen.svg" alt="Build Status">
  <img src="https://img.shields.io/badge/node-%3E%3D14.0.0-blue" alt="Node Version">
  <img src="https://img.shields.io/badge/license-MIT-orange" alt="License">
  <a href="https://github.com/yinzhenCoder/pg-sync-expert/stargazers"><img src="https://img.shields.io/github/stars/yinzhenCoder/pg-sync-expert" alt="GitHub Stars"></a>
</p>

<p align="center">
  <strong>A modern, high-performance, and visualized PostgreSQL database batch synchronization and migration tool.</strong><br>
  Say goodbye to sluggish logical transfers. Built on Pipe Stream technology, designed for Developers and DBAs.
</p>
<p align="center">
  <img src="assets/demo.gif" alt="PostgreSQL Sync Expert Demo" width="100%">
</p>

---

## ✨ Why Choose It? (Key Features)

Traditional database management tools (like Navicat, DBeaver) are often slow and prone to freezing when synchronizing large amounts of data across databases. **PG-Sync-Expert** solves this problem:

* 🚀 **Blazing Fast Sync**: Powered by `pg_dump | psql` pipe stream technology under the hood, it is **10x faster** than traditional GUI tools.
* 🎨 **Modern Interaction**: Drawer-style forms, inline validation, and grouping management provide a silky-smooth, native app-like experience.
* 🛡️ **Secure & Reliable**: Supports **data source connection testing**, **Bin directory validation**, and automatic conflict detection before synchronization.
* 📊 **End-to-End Monitoring**: Visualized progress bars and real-time scrolling console logs keep everything under control.
* 📝 **Audit Logs**: Built-in log recorder supporting keyword highlighting search, backup export, and secure clearing for operation auditing.
* 🔒 **Privacy Focused**: All configuration data is stored locally in your browser (LocalStorage) and never passes through any cloud servers.

---

## 🖼️ Feature Preview (Screenshots)

### 1. Modern Dashboard & Group Management
Supports grouping data sources (folders), drag-and-drop experience, and one-click health checks for all connections.
![Dashboard](assets/home-dashboard.png)

### 2. Elegant Drawer Interaction
Abandoning annoying pop-ups for a side-sliding drawer configuration, supporting real-time inline validation and password visibility toggling.
![Drawer Interaction](assets/add-source-drawer.png)

### 3. Visualized Synchronization Monitoring
No more "black box" operations! Real-time display of database creation, deletion, and data transfer details.
![Sync Process](assets/step3.png)

### 4. Professional Log Audit System
Built-in log viewer supporting regex search, keyword highlighting, one-click export, and secure deletion logic.
![Log Audit](assets/log-audit.png)

---

## 🛠️ Quick Start

### Prerequisites
1.  **Node.js**: Version must be >= 14.0.0.
2.  **PostgreSQL Client**: PostgreSQL must be installed on the local machine (requires `pg_dump` and `psql` commands).

### Installation & Run

```bash
# 1. Clone the repository
git clone [https://github.com/yinzhenCoder/pg-sync-expert.git](https://github.com/yinzhenCoder/pg-sync-expert.git)

# 2. Enter the directory
cd pg-sync-expert

# 3. Install dependencies
npm install

# 4. Start the service
node server.js

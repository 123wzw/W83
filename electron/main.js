const { app, BrowserWindow, ipcMain } = require('electron')
const path = require('node:path')
const { Pool } = require('pg')

const BYTEA_PREVIEW_LIMIT = 1024

let pool = null

function createWindow() {
  const mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  if (process.env.NODE_ENV === 'development') {
    mainWindow.loadURL('http://localhost:5173')
    mainWindow.webContents.openDevTools()
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
  }
}

app.whenReady().then(() => {
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (pool) {
    pool.end().catch(() => {})
    pool = null
  }
  if (process.platform !== 'darwin') app.quit()
})

ipcMain.handle('pg:connect', async (_event, config) => {
  try {
    if (pool) {
      await pool.end().catch(() => {})
    }
    pool = new Pool({
      host: config.host,
      port: config.port || 5432,
      database: config.database,
      user: config.user,
      password: config.password,
      max: 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000
    })
    const client = await pool.connect()
    await client.query('SELECT 1')
    client.release()
    return { success: true }
  } catch (err) {
    if (pool) {
      pool.end().catch(() => {})
      pool = null
    }
    return { success: false, error: err.message }
  }
})

ipcMain.handle('pg:disconnect', async () => {
  if (pool) {
    await pool.end().catch(() => {})
    pool = null
  }
  return { success: true }
})

ipcMain.handle('pg:list-schemas', async () => {
  if (!pool) return { success: false, error: 'Not connected' }
  try {
    const res = await pool.query(
      "SELECT schema_name FROM information_schema.schemata WHERE schema_name NOT IN ('pg_catalog', 'information_schema') ORDER BY schema_name"
    )
    return { success: true, data: res.rows.map(r => r.schema_name) }
  } catch (err) {
    return { success: false, error: err.message }
  }
})

ipcMain.handle('pg:list-tables', async (_event, schema) => {
  if (!pool) return { success: false, error: 'Not connected' }
  try {
    const res = await pool.query(
      'SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_name',
      [schema]
    )
    return { success: true, data: res.rows.map(r => r.table_name) }
  } catch (err) {
    return { success: false, error: err.message }
  }
})

function serializeValue(value, dataTypeOid) {
  if (value === null || value === undefined) return null
  if (value instanceof Buffer) {
    const truncated = value.length > BYTEA_PREVIEW_LIMIT
    const buf = truncated ? value.subarray(0, BYTEA_PREVIEW_LIMIT) : value
    return {
      __bytea: true,
      base64: buf.toString('base64'),
      truncated,
      originalLength: value.length
    }
  }
  if (typeof value === 'bigint') return value.toString()
  if (value instanceof Date) return value.toISOString()
  return value
}

function serializeRow(row, fields) {
  const out = {}
  for (const field of fields) {
    out[field.name] = serializeValue(row[field.name], field.dataTypeID)
  }
  return out
}

ipcMain.handle('pg:query', async (_event, { schema, table, limit }) => {
  if (!pool) return { success: false, error: 'Not connected' }
  const lim = limit || 100
  try {
    const res = await pool.query(
      `SELECT * FROM "${schema}"."${table}" LIMIT ${lim}`
    )
    const columns = res.fields.map(f => ({
      name: f.name,
      dataTypeID: f.dataTypeID
    }))
    const rows = res.rows.map(r => serializeRow(r, res.fields))
    return { success: true, data: { columns, rows } }
  } catch (err) {
    return { success: false, error: err.message }
  }
})

ipcMain.handle('pg:execute', async (_event, sql) => {
  if (!pool) return { success: false, error: 'Not connected' }
  try {
    const res = await pool.query(sql)
    if (res.fields && res.fields.length > 0) {
      const columns = res.fields.map(f => ({
        name: f.name,
        dataTypeID: f.dataTypeID
      }))
      const rows = res.rows.map(r => serializeRow(r, res.fields))
      return { success: true, data: { columns, rows }, rowCount: res.rowCount }
    }
    return { success: true, rowCount: res.rowCount }
  } catch (err) {
    return { success: false, error: err.message }
  }
})

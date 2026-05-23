const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('pgApi', {
  connect: (config) => ipcRenderer.invoke('pg:connect', config),
  disconnect: () => ipcRenderer.invoke('pg:disconnect'),
  listSchemas: () => ipcRenderer.invoke('pg:list-schemas'),
  listTables: (schema) => ipcRenderer.invoke('pg:list-tables', schema),
  query: (schema, table, limit) =>
    ipcRenderer.invoke('pg:query', { schema, table, limit }),
  execute: (sql) => ipcRenderer.invoke('pg:execute', sql)
})

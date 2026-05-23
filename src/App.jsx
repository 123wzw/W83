import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react'

const BYTEA_PREVIEW_LIMIT = 1024

function escapeSqlLiteral(value) {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number' || typeof value === 'bigint') return String(value)
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if (value instanceof Date) return `'${value.toISOString()}'`
  if (typeof value === 'object') {
    if (value.__bytea) {
      if (value.truncated) return "NULL /* bytea truncated, cannot generate */"
      return `'\\x${Buffer.from(value.base64, 'base64').toString('hex')}'`
    }
    return `'${JSON.stringify(value).replace(/'/g, "''")}'`
  }
  return `'${String(value).replace(/'/g, "''")}'`
}

function escapeIdentifier(name) {
  return `"${name.replace(/"/g, '""')}"`
}

function formatCellValue(value, isEditing, editValue, onEditChange, onEditCommit, onEditStart) {
  if (isEditing) {
    return (
      <input
        className="cell-input"
        autoFocus
        value={editValue ?? ''}
        onChange={e => onEditChange(e.target.value)}
        onBlur={onEditCommit}
        onKeyDown={e => {
          if (e.key === 'Enter') onEditCommit()
          else if (e.key === 'Escape') onEditCommit(true)
        }}
      />
    )
  }

  const handleClick = (e) => {
    e.stopPropagation()
    if (value && typeof value === 'object' && value.__bytea) return
    onEditStart()
  }

  if (value === null || value === undefined) {
    return <span className="cell-null" onClick={handleClick}>NULL</span>
  }
  if (typeof value === 'object' && value.__bytea) {
    const { base64, truncated, originalLength } = value
    const preview = base64.length > 80 ? base64.slice(0, 80) + '...' : base64
    return (
      <span className="bytea-cell" title={base64}>
        {truncated && <span className="bytea-trunc">[截断 {originalLength}→{BYTEA_PREVIEW_LIMIT}B]</span>}
        <span className="bytea-preview">{preview}</span>
      </span>
    )
  }
  if (typeof value === 'object') return <span onClick={handleClick}>{JSON.stringify(value)}</span>
  return <span className="cell-value" onClick={handleClick}>{String(value)}</span>
}

function ConnectionForm({ onConnect, connecting }) {
  const [host, setHost] = useState('localhost')
  const [port, setPort] = useState('5432')
  const [database, setDatabase] = useState('')
  const [user, setUser] = useState('postgres')
  const [password, setPassword] = useState('')

  const handleSubmit = (e) => {
    e.preventDefault()
    onConnect({ host, port: parseInt(port, 10), database, user, password })
  }

  return (
    <form className="conn-form" onSubmit={handleSubmit}>
      <h2>连接数据库</h2>
      <label>
        主机
        <input value={host} onChange={e => setHost(e.target.value)} disabled={connecting} />
      </label>
      <label>
        端口
        <input value={port} onChange={e => setPort(e.target.value)} disabled={connecting} />
      </label>
      <label>
        数据库
        <input value={database} onChange={e => setDatabase(e.target.value)} disabled={connecting} />
      </label>
      <label>
        用户
        <input value={user} onChange={e => setUser(e.target.value)} disabled={connecting} />
      </label>
      <label>
        密码
        <input type="password" value={password} onChange={e => setPassword(e.target.value)} disabled={connecting} />
      </label>
      <button type="submit" disabled={connecting}>
        {connecting ? '连接中...' : '连接'}
      </button>
    </form>
  )
}

function DbTree({ schemas, tablesBySchema, expandedSchemas, onToggleSchema, onSelectTable, selectedTable }) {
  return (
    <div className="db-tree">
      <div className="tree-header">数据库</div>
      {schemas.length === 0 && <div className="tree-empty">暂无 Schema</div>}
      {schemas.map(schema => {
        const isExpanded = expandedSchemas.has(schema)
        const tables = tablesBySchema[schema] || []
        return (
          <div key={schema} className="schema-node">
            <div
              className={`schema-label ${isExpanded ? 'expanded' : ''}`}
              onClick={() => onToggleSchema(schema)}
            >
              <span className="tree-toggle">{isExpanded ? '▾' : '▸'}</span>
              <span className="tree-icon">📁</span>
              <span>{schema}</span>
            </div>
            {isExpanded && (
              <div className="table-list">
                {tables.length === 0 && <div className="tree-empty indent">加载中...</div>}
                {tables.map(table => (
                  <div
                    key={table}
                    className={`table-node ${selectedTable?.schema === schema && selectedTable?.table === table ? 'selected' : ''}`}
                    onClick={() => onSelectTable(schema, table)}
                  >
                    <span className="tree-icon">📋</span>
                    <span>{table}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function EditableCell({ value, isEditing, editValue, onEditChange, onEditCommit, onEditStart, isNewRow, isDeleted }) {
  const display = formatCellValue(value, isEditing, editValue, onEditChange, onEditCommit, onEditStart)
  const classes = ['cell-content']
  if (isEditing) classes.push('cell-editing')
  if (isNewRow) classes.push('row-new')
  if (isDeleted) classes.push('row-deleted')
  return <div className={classes.join(' ')}>{display}</div>
}

function DataGrid({
  data, loading,
  edits, onCellEdit, onCellCommit,
  newRows, onNewRowEdit, onNewRowCommit, onRemoveNewRow,
  deletedRows, onToggleDeleteRow,
  editingCell, setEditingCell,
  newRowDrafts, setNewRowDrafts
}) {
  if (loading) return <div className="data-loading">加载中...</div>
  if (!data) return <div className="data-empty">选择左侧表以查看数据</div>
  if (!data.columns || data.columns.length === 0) return <div className="data-empty">无数据</div>

  return (
    <div className="data-grid-wrapper">
      <table className="data-grid">
        <thead>
          <tr>
            <th className="col-ops">操作</th>
            {data.columns.map(col => (
              <th key={col.name}>{col.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row, rowIdx) => {
            const isDeleted = deletedRows.has(rowIdx)
            const rowEdits = edits[rowIdx] || {}
            return (
              <tr key={rowIdx} className={isDeleted ? 'row-deleted' : ''}>
                <td className="col-ops">
                  <button
                    className={`btn-op ${isDeleted ? 'btn-restore' : 'btn-delete'}`}
                    onClick={() => onToggleDeleteRow(rowIdx)}
                    title={isDeleted ? '恢复' : '标记删除'}
                  >
                    {isDeleted ? '↩' : '✕'}
                  </button>
                </td>
                {data.columns.map(col => {
                  const cellKey = `${rowIdx}:${col.name}`
                  const isEditing = editingCell === cellKey
                  const originalVal = row[col.name]
                  const editedVal = rowEdits[col.name]
                  const displayVal = isEditing
                    ? (newRowDrafts[cellKey] ?? (editedVal !== undefined ? editedVal : originalVal))
                    : (editedVal !== undefined ? editedVal : originalVal)
                  return (
                    <td key={col.name} className={isDeleted ? 'cell-deleted' : ''}>
                      <EditableCell
                        value={displayVal}
                        isEditing={isEditing}
                        editValue={newRowDrafts[cellKey]}
                        onEditChange={(v) => setNewRowDrafts(prev => ({ ...prev, [cellKey]: v }))}
                        onEditCommit={(cancel) => {
                          if (cancel) {
                            setNewRowDrafts(prev => {
                              const n = { ...prev }
                              delete n[cellKey]
                              return n
                            })
                          } else {
                            const draft = newRowDrafts[cellKey]
                            if (draft !== undefined && draft !== originalVal) {
                              onCellEdit(rowIdx, col.name, draft)
                            }
                          }
                          setEditingCell(null)
                        }}
                        onEditStart={() => setEditingCell(cellKey)}
                        isNewRow={false}
                        isDeleted={isDeleted}
                      />
                    </td>
                  )
                })}
              </tr>
            )
          })}
          {newRows.map((row, rowIdx) => {
            const rowKey = `new:${rowIdx}`
            return (
              <tr key={rowKey} className="row-new">
                <td className="col-ops">
                  <button
                    className="btn-op btn-remove"
                    onClick={() => onRemoveNewRow(rowIdx)}
                    title="移除新行"
                  >
                    ✕
                  </button>
                </td>
                {data.columns.map(col => {
                  const cellKey = `${rowKey}:${col.name}`
                  const isEditing = editingCell === cellKey
                  const val = row[col.name]
                  return (
                    <td key={col.name} className="cell-new">
                      <EditableCell
                        value={val}
                        isEditing={isEditing}
                        editValue={newRowDrafts[cellKey]}
                        onEditChange={(v) => setNewRowDrafts(prev => ({ ...prev, [cellKey]: v }))}
                        onEditCommit={(cancel) => {
                          if (cancel) {
                            setNewRowDrafts(prev => {
                              const n = { ...prev }
                              delete n[cellKey]
                              return n
                            })
                          } else {
                            const draft = newRowDrafts[cellKey]
                            if (draft !== undefined) {
                              onNewRowEdit(rowIdx, col.name, draft)
                            }
                          }
                          setEditingCell(null)
                        }}
                        onEditStart={() => setEditingCell(cellKey)}
                        isNewRow={true}
                        isDeleted={false}
                      />
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function SqlPanel({ sql, onCopy, onClear, onExecute, executing }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(sql)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {}
  }

  return (
    <div className="sql-panel">
      <div className="sql-header">
        <span className="sql-title">SQL 生成器</span>
        <div className="sql-actions">
          <button className="btn-sql" onClick={handleCopy} disabled={!sql}>
            {copied ? '已复制' : '复制'}
          </button>
          <button className="btn-sql" onClick={onClear} disabled={!sql}>
            清空
          </button>
          <button className="btn-sql btn-exec" onClick={onExecute} disabled={!sql || executing}>
            {executing ? '执行中...' : '执行'}
          </button>
        </div>
      </div>
      <div className="sql-body">
        <pre className="sql-pre">{sql || '-- 修改数据后，这里将自动生成对应的 SQL 语句'}</pre>
      </div>
    </div>
  )
}

export default function App() {
  const [connected, setConnected] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [connError, setConnError] = useState('')
  const [schemas, setSchemas] = useState([])
  const [tablesBySchema, setTablesBySchema] = useState({})
  const [expandedSchemas, setExpandedSchemas] = useState(new Set())
  const [selectedTable, setSelectedTable] = useState(null)
  const [gridData, setGridData] = useState(null)
  const [gridLoading, setGridLoading] = useState(false)
  const [gridError, setGridError] = useState('')
  const [executing, setExecuting] = useState(false)

  const [edits, setEdits] = useState({})
  const [newRows, setNewRows] = useState([])
  const [deletedRows, setDeletedRows] = useState(new Set())
  const [editingCell, setEditingCell] = useState(null)
  const [newRowDrafts, setNewRowDrafts] = useState({})

  const handleConnect = useCallback(async (config) => {
    setConnecting(true)
    setConnError('')
    const result = await window.pgApi.connect(config)
    setConnecting(false)
    if (result.success) {
      setConnected(true)
      const sRes = await window.pgApi.listSchemas()
      if (sRes.success) {
        setSchemas(sRes.data)
      }
    } else {
      setConnError(result.error)
    }
  }, [])

  const handleDisconnect = useCallback(async () => {
    await window.pgApi.disconnect()
    setConnected(false)
    setSchemas([])
    setTablesBySchema({})
    setExpandedSchemas(new Set())
    setSelectedTable(null)
    setGridData(null)
    setEdits({})
    setNewRows([])
    setDeletedRows(new Set())
    setEditingCell(null)
    setNewRowDrafts({})
  }, [])

  const handleToggleSchema = useCallback(async (schema) => {
    setExpandedSchemas(prev => {
      const next = new Set(prev)
      if (next.has(schema)) {
        next.delete(schema)
      } else {
        next.add(schema)
        if (!tablesBySchema[schema]) {
          window.pgApi.listTables(schema).then(res => {
            if (res.success) {
              setTablesBySchema(prev2 => ({ ...prev2, [schema]: res.data }))
            }
          })
        }
      }
      return next
    })
  }, [tablesBySchema])

  const handleSelectTable = useCallback(async (schema, table) => {
    setSelectedTable({ schema, table })
    setGridLoading(true)
    setGridError('')
    setEdits({})
    setNewRows([])
    setDeletedRows(new Set())
    setEditingCell(null)
    setNewRowDrafts({})
    const res = await window.pgApi.query(schema, table, 100)
    setGridLoading(false)
    if (res.success) {
      setGridData(res.data)
    } else {
      setGridError(res.error)
      setGridData(null)
    }
  }, [])

  const handleCellEdit = useCallback((rowIdx, colName, value) => {
    setEdits(prev => {
      const rowEdits = { ...(prev[rowIdx] || {}) }
      rowEdits[colName] = value
      return { ...prev, [rowIdx]: rowEdits }
    })
  }, [])

  const handleNewRowEdit = useCallback((rowIdx, colName, value) => {
    setNewRows(prev => {
      const next = [...prev]
      next[rowIdx] = { ...next[rowIdx], [colName]: value }
      return next
    })
  }, [])

  const handleAddNewRow = useCallback(() => {
    setNewRows(prev => [...prev, {}])
  }, [])

  const handleRemoveNewRow = useCallback((rowIdx) => {
    setNewRows(prev => prev.filter((_, i) => i !== rowIdx))
    setNewRowDrafts(prev => {
      const n = { ...prev }
      Object.keys(n).forEach(k => {
        if (k.startsWith(`new:${rowIdx}:`)) delete n[k]
      })
      return n
    })
  }, [])

  const handleToggleDeleteRow = useCallback((rowIdx) => {
    setDeletedRows(prev => {
      const next = new Set(prev)
      if (next.has(rowIdx)) next.delete(rowIdx)
      else next.add(rowIdx)
      return next
    })
  }, [])

  const handleClearChanges = useCallback(() => {
    setEdits({})
    setNewRows([])
    setDeletedRows(new Set())
    setEditingCell(null)
    setNewRowDrafts({})
  }, [])

  const generatedSql = useMemo(() => {
    if (!gridData || !selectedTable) return ''
    const tableId = `${escapeIdentifier(selectedTable.schema)}.${escapeIdentifier(selectedTable.table)}`
    const stmts = []

    for (const [rowIdxStr, rowEdits] of Object.entries(edits)) {
      const rowIdx = parseInt(rowIdxStr, 10)
      if (deletedRows.has(rowIdx)) continue
      const originalRow = gridData.rows[rowIdx]
      if (!originalRow) continue
      const setParts = []
      for (const [col, val] of Object.entries(rowEdits)) {
        setParts.push(`${escapeIdentifier(col)} = ${escapeSqlLiteral(val)}`)
      }
      if (setParts.length === 0) continue
      const whereParts = gridData.columns.map(col =>
        `${escapeIdentifier(col.name)} = ${escapeSqlLiteral(originalRow[col.name])}`
      )
      stmts.push(`UPDATE ${tableId}\nSET ${setParts.join(', ')}\nWHERE ${whereParts.join(' AND ')};`)
    }

    for (const row of newRows) {
      const cols = Object.keys(row)
      if (cols.length === 0) continue
      const colList = cols.map(escapeIdentifier).join(', ')
      const valList = cols.map(c => escapeSqlLiteral(row[c])).join(', ')
      stmts.push(`INSERT INTO ${tableId} (${colList})\nVALUES (${valList});`)
    }

    for (const rowIdx of deletedRows) {
      const originalRow = gridData.rows[rowIdx]
      if (!originalRow) continue
      const whereParts = gridData.columns.map(col =>
        `${escapeIdentifier(col.name)} = ${escapeSqlLiteral(originalRow[col.name])}`
      )
      stmts.push(`DELETE FROM ${tableId}\nWHERE ${whereParts.join(' AND ')};`)
    }

    return stmts.join('\n\n')
  }, [edits, newRows, deletedRows, gridData, selectedTable])

  const handleExecuteSql = useCallback(async () => {
    if (!generatedSql) return
    setExecuting(true)
    const res = await window.pgApi.execute(generatedSql)
    setExecuting(false)
    if (res.success) {
      setEdits({})
      setNewRows([])
      setDeletedRows(new Set())
      setEditingCell(null)
      setNewRowDrafts({})
      if (selectedTable) {
        setGridLoading(true)
        const qRes = await window.pgApi.query(selectedTable.schema, selectedTable.table, 100)
        setGridLoading(false)
        if (qRes.success) {
          setGridData(qRes.data)
        }
      }
    } else {
      alert(`执行失败: ${res.error}`)
    }
  }, [generatedSql, selectedTable])

  const hasChanges = Object.keys(edits).length > 0 || newRows.length > 0 || deletedRows.size > 0

  return (
    <div className="app">
      {!connected && (
        <div className="conn-wrapper">
          <ConnectionForm onConnect={handleConnect} connecting={connecting} />
          {connError && <div className="conn-error">{connError}</div>}
        </div>
      )}
      {connected && (
        <div className="main-layout">
          <aside className="sidebar">
            <div className="sidebar-header">
              <button className="disconnect-btn" onClick={handleDisconnect}>断开连接</button>
            </div>
            <DbTree
              schemas={schemas}
              tablesBySchema={tablesBySchema}
              expandedSchemas={expandedSchemas}
              onToggleSchema={handleToggleSchema}
              onSelectTable={handleSelectTable}
              selectedTable={selectedTable}
            />
          </aside>
          <main className="content">
            {selectedTable && (
              <div className="table-title-row">
                <div className="table-title">
                  {selectedTable.schema}.{selectedTable.table}
                  <span className="row-hint">（最多显示 100 行）</span>
                  {hasChanges && <span className="changes-badge">{Object.keys(edits).length + newRows.length + deletedRows.size} 处变更</span>}
                </div>
                <div className="table-actions">
                  <button className="btn-action" onClick={handleAddNewRow} disabled={!gridData}>
                    + 新增行
                  </button>
                  <button className="btn-action btn-clear" onClick={handleClearChanges} disabled={!hasChanges}>
                    重置变更
                  </button>
                </div>
              </div>
            )}
            {gridError && <div className="grid-error">{gridError}</div>}
            <div className="grid-area">
              <DataGrid
                data={gridData}
                loading={gridLoading}
                edits={edits}
                onCellEdit={handleCellEdit}
                onCellCommit={() => {}}
                newRows={newRows}
                onNewRowEdit={handleNewRowEdit}
                onNewRowCommit={() => {}}
                onRemoveNewRow={handleRemoveNewRow}
                deletedRows={deletedRows}
                onToggleDeleteRow={handleToggleDeleteRow}
                editingCell={editingCell}
                setEditingCell={setEditingCell}
                newRowDrafts={newRowDrafts}
                setNewRowDrafts={setNewRowDrafts}
              />
            </div>
            <SqlPanel
              sql={generatedSql}
              onClear={handleClearChanges}
              onExecute={handleExecuteSql}
              executing={executing}
            />
          </main>
        </div>
      )}
    </div>
  )
}

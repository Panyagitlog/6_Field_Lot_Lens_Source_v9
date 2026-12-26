import React from 'react'
import ReactDOM from 'react-dom/client'
import DMCFSBulkApp from './App'
import { ToolsProvider } from './steps/dialog'
import './mail.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ToolsProvider><DMCFSBulkApp /></ToolsProvider>
  </React.StrictMode>,
)

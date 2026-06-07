import React from 'react'
import ReactDOM from 'react-dom/client'
import './styles/global.css'
import { AppProvider } from './state/store.jsx'
import App from './App.jsx'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AppProvider>
      <App />
    </AppProvider>
  </React.StrictMode>
)

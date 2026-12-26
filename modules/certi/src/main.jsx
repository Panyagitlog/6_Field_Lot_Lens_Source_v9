import React from "react";
import {createRoot} from "react-dom/client";
import App from "./App";
import "./style.css";
import "./suite.css";
window.setSuiteTheme=theme=>document.documentElement.dataset.theme=theme;
window.setSuiteTheme('dark');
createRoot(document.getElementById('root')).render(<App/>);

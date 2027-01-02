import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./styles/theme.css";
import "./styles/brand.css";
import "./styles/theme-polish.css";
class Boundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (this.state.error) return <div className="error-page"><h2>Something went wrong</h2><p>{String(this.state.error.message || this.state.error)}</p><button className="btn" onClick={() => location.reload()}>Reload</button></div>;
    return this.props.children;
  }
}
createRoot(document.getElementById("root")).render(<Boundary><App /></Boundary>);

import "./styles/enterprise.css";
import "./styles/motion.css";

import "./studio/tokens.css";
import "./studio/workspace.css";
import "./studio/surfaces.css";
import "./studio/responsive.css";
import "./workspace/workspace.css";
import "./studio/luxe.css";
import "./studio/glass.css";

import "./styles/workspace-collections.css";

import "./styles/aura.css";

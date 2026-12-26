import React, { useEffect, lazy } from "react";
import "./suite.css";
import { useFrameKeys } from "../studio/Studio.jsx";
import { catalog } from "../workspace/catalog.js";
const Tools = lazy(() => import("./Tools.jsx"));
const Payroll = lazy(() => import("../payroll/Payslips.jsx"));
export function Workbench({ id, light, setBusy, frame, setRows, setStatus, incoming }) {
  const [, name, group] = catalog.find((t) => t[0] === id);
  const url = { certi: "./certiscan.html", ojt: "./ojt/index.html" }[id];
  useFrameKeys(frame, url);
  const sync = () =>
    frame.current?.contentWindow?.setSuiteTheme?.(light ? "light" : "dark");
  useEffect(() => {
    sync();
  }, [light]);
  if (id === "payslip") return <Payroll {...{ setBusy, setRows, setStatus }} />;
  return (
    <main className={"ll-workbench " + (light ? "lotlens-light" : "")}>
      {url ? (
        <iframe ref={frame} onLoad={sync} src={url} title={name} />
      ) : (
        <Tools key={id} id={id} title={name} group={group} setBusy={setBusy} incoming={incoming} />
      )}
    </main>
  );
}

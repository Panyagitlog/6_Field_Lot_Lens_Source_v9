import { AlarmClock, Archive, AudioLines, ChartNoAxesCombined, ClipboardCheck, Database, FileCheck2, FileSearch, FileSignature, FileStack, FolderTree, GraduationCap, Layers3, Mail, MessagesSquare, MonitorPlay, MonitorSmartphone, ReceiptIndianRupee, Rocket, Scale, ScanLine, ScrollText, Scissors, Sheet, UserRoundSearch, Users } from "lucide-react";
const ADMIN = "Administration";
// Internal IDs never change: settings, updates, permissions and stored favourites depend on them.
// The third value is the colour shared with the icon.
export const catalog = [
  ["checker", "Enrollment Verify", "mint", "Compare six fields in enrollment letters with your Excel master.", FileSearch],
  ["extraction", "Enrollment Extract", "mint", "Extract details from enrollment letters into Excel.", Sheet],
  ["certi", "Certificate Verify", "mint", "Scan and verify Jain University certificates.", ScanLine],
  ["sort", "Document Classifier", "mint", "Group, compress and rename PDFs by company.", FolderTree],
  ["payslip", "Payroll Studio", "coral", "Check stipend data and generate A4 payslips.", ReceiptIndianRupee],
  ["letter", "Letter Studio", "coral", "Create WILP experience letters in Word and PDF.", FileSignature],
  ["ojt", "OJT Studio", "coral", "Prepare OJT reports and merge scanned pages.", GraduationCap],
  ["bulk-mail", "Mail Studio", "coral", "Send letters, certificates and stipend payslips.", Mail],
  ["sidh", "SIDH Checker", "coral", "Compare a student list with a signed-in Skill India batch.", UserRoundSearch],
  ["exam", "Exam Tracker", "coral", "Mark who has finished an exam from students' \"Exam Submitted\" screenshots.", ClipboardCheck],
  ["split", "PDF Split", "aqua", "Split files by page count, range or size.", Scissors],
  ["compress", "Precision Compress", "aqua", "Reduce file size and check every result before saving.", Archive],
  ["studio", "Document Studio", "aqua", "Organize, convert, edit, secure and sign documents.", Layers3],
  ["datahub", "DataHub", "violet", "Find, preview and organise company documents on the NAS.", Database],
  ["connect", "DataHub Connect", "violet", "Message colleagues, share verified files and follow tasks.", MessagesSquare],
  ["whatsapp", "WhatsApp Scheduler", "mint", "Send messages to groups at a set time every day, or in bulk from Excel.", AlarmClock],
  ["lectureflow", "LectureFlow", "mint", "Run scheduled Google Meet and Zoom lectures from recorded video, with recording, screenshots and attendance.", MonitorPlay],
  ["legal", "AI Legal Agent", "violet", "Review contracts with an AI that runs only on this computer.", Scale],
  ["vox_studio", "Vox Studio", "mint", "Your Voice. Infinite Possibilities. Create authorized voices, convert speech and edit audio.", AudioLines],
  ["vox", "Vox • Dictation & transcription", "violet", "Type with your voice, turn recordings into text and text into speech.", AudioLines],
  ["sync", "MasterSync AI", "aqua", "Combine and continuously synchronize Excel masters with local AI-assisted column mapping.", Sheet],
  ["data", "DataLens AI Studio", "aqua", "Understand, check, clean, compare and chart any Excel file.", ChartNoAxesCombined],
];
export const adminTools = [
  ["releases", "Release Management", ADMIN, "Verify, publish and review software releases.", Rocket],
  ["users", "User Management", ADMIN, "Search employees and manage Head Office access.", Users],
  ["devices", "Device Management", ADMIN, "See installed versions and last check-ins.", MonitorSmartphone],
  ["audit", "Audit Logs", ADMIN, "Search and export the audit log of this computer.", ScrollText],
];
export const appName = (id) => catalog.find((t) => t[0] === id)?.[1] || { admin: "Administration", desktop: "6 Field Lot Lens" }[id] || id;
// Former names stay searchable.
export const aliases = { sync: "master sync studio excel sync etl merge consolidate combine master workbook sd asd skill diploma advanced folder monitor", exam: "dmcfs exam tracker submitted screenshot submission student whatsapp group result marks follow up reminder call list not received", lectureflow: "google meet zoom lecture automation studio prerecorded video class training wilp schedule recording screenshot attendance report", data: "excel spreadsheet csv duplicates missing data quality clean pivot dashboard chart compare merge reconcile report power bi query tableau analysis", vox: "voice audio typing dictation transcription transcribe speech recording whisper subtitles captions text to speech narrator noise convert mp3 meeting", legal: "contract review risk compliance lawyer agreement ai llm gemma ollama clause", whatsapp: "whatsapp web automation bulk group message sending contacts excel daily alarm schedule draft", checker: "enrollment lot checker", extraction: "enrollment data extraction", sort: "company wise pdf sorter", "bulk-mail": "bulk mail distribution", certi: "jain university certiscan", ojt: "on the job training", split: "pdf splitter", letter: "experience letter generator wilp", payslip: "all in one payroll stipend payslip generator", sidh: "skill india", compress: "reduce size zip 7z archive", studio: "pdf editor word excel ocr sign merge image", connect: "chat message group announcement task share file voice communication excel sync etl merge consolidate combine master workbook sd asd skill diploma advanced nas folder monitor aadhaar vlookup copy paste", datahub: "nas files search duplicates backup recovery" };
export const quick = {
  studio: [["Merge PDF", { tool: "merge" }, FileStack], ["Searchable PDF", { tool: "ocr" }, FileCheck2]],
  compress: [["Lossless", { mode: "lossless" }], ["Target size", { mode: "target" }]],
  datahub: [["Search", { tab: "search" }], ["Recovery", { tab: "recovery" }]],
  whatsapp: [["New message", { compose: true }], ["History", { tab: "history" }]],
  lectureflow: [["Live Studio", { tab: "live" }], ["Lecture setups", { tab: "setups" }]],
  data: [["Compare files", { tool: "compare" }], ["Merge files", { tool: "merge" }]],
  vox: [["Transcribe", { tab: "transcribe" }], ["Voice", { tab: "voice" }]],
  connect: [["Tasks", { tab: "tasks" }], ["Shared files", { tab: "files" }], ["MasterSync AI", { tab: "sync" }]],
};

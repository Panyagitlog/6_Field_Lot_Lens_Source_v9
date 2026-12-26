# AI Legal Agent

Reviews contracts with a free AI that runs on this computer. No account, no API key, no other program. It helps you read a contract. **It is not legal advice and does not replace a lawyer.**

## Set up once

1. Open **AI Legal Agent**.
2. Select **Download, 2.6 GB** and confirm. Internet is needed for this download only. If it stops, start it again: it continues where it stopped.

The computer should have Windows 10 or 11 (64-bit) and 8 GB memory or more.

## Review a contract

1. Choose a PDF, Word (.docx), ODT or text file. Scanned PDF pages are read with OCR (English, Hindi, Marathi).
2. Choose contract review, risk assessment, compliance check, topics for a lawyer, a question, or the clause checklist.
3. Select **Start**. You can use other applications meanwhile. **Save as PDF** keeps the report.

## Speed

Measured with the real AI on a two-page contract, 4 processor cores (server computer), no graphics card, Fast. Your computer can be faster or slower. A longer contract takes longer, about in proportion to its length.

| Task | Time |
|---|---|
| Risk assessment with summary | about 60 s |
| One question | about 17 s |

**Fast** (first choice) sends the whole team through the contract once and gives short answers. For a question on a long contract it reads only the matching pages, and the report says which. **Thorough** lets every reviewer read everything: up to three times as long.

The AI is loaded as soon as you choose a contract, findings appear while it works, and the text stays in memory for the next question. After ten minutes without use the AI gives its memory back.

## Can I trust the result?

- Every finding must quote the contract. The application searches that quote in the document. Amounts must match exactly.
- Findings whose quote does not exist are listed under **without proof** and are not used for the summary.
- A figure in the summary that is not in the contract is marked. Pages the AI could not review are named.
- The proof shows that the sentence exists. **It does not show that the AI understood it correctly, or that nothing was missed.** This is a small AI, not one like Claude or ChatGPT. In the sample contract it found five real risks but not all of them. Read important clauses yourself.
- Court cases and law sections are not researched, because a small AI invents them. Use **Topics for a lawyer** as a list of questions.

## Privacy

- The contract does not leave the computer. The AI runs in its own process and opens no network connection. The rest of the application still blocks the internet; the download has its own connection that reaches only Docker Hub.
- The download asks Docker Hub for one fixed public file. Its SHA-256 checksum is built into the application, and a different file is deleted.
- Reports are encrypted for the Windows account and separate for each employee; the latest 100 are kept. The audit log has the file name and the number of findings, no contract text.
- Administrators can switch the application off under Settings, Workspace policy, **Use AI Legal Agent**.

If Ollama is already installed, its local models can also be chosen. Its cloud models are never offered.

## Origin and licences

- The AI model is Gemma 4 E2B by Google, Apache License 2.0. It is downloaded by the user and is not part of the installer.
- The engine is llama.cpp through node-llama-cpp, MIT License.
- The idea of the team and its tasks comes from `ai_legal_agent_team` in [awesome-llm-apps](https://github.com/Shubhamsaboo/awesome-llm-apps), Apache License 2.0. This is a new implementation. Python, Streamlit, Qdrant and OpenAI are not used.

## Limits

- The built-in AI works on Windows. On Linux, Electron refuses the large memory blocks of the engine; Ollama can be used there.
- Graphics cards are not used by the built-in AI.

## For developers

`LOTLENS_MODEL=<folder with gemma-4-e2b.gguf>` runs the tests with the real AI (`tests/workspace/legal-local.test.cjs`, `workspace.cjs --part 10`). Without it, stand-ins for the AI and the download are used.  `LOTLENS_MODEL=download` in part 10 also tests the real download.

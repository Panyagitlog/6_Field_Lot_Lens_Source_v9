# Vox Studio: guide

Vox Studio works on the computer itself. It needs no account, no key and no payment. Only the download of the models needs the internet.

## First use
1. Open Vox Studio, then **Models**. To keep drive C: free, select **Change folder** first (for example `D:\LotLens\AI-Models`).
2. Download **Whisper large-v3-turbo** (564 MB) for speech to text. On a computer with less than 12 GB of memory, use **Whisper base** (208 MB, English).
3. Download **Kokoro 82M** (132 MB) for voices, **Speaker detection** (47 MB) and **DPDFNet 2** (11 MB, noise) if you need them.

A download can be paused. It continues where it stopped.

## Voice typing
Turn it on in **Voice typing**. Put the cursor into any program, press **Ctrl + Shift + Space**, speak, and press the keys again. You can also hold the keys while you speak. **Esc** cancels.

- Styles other than "Exactly as heard" and "Clean" use the free AI of AI Legal Agent. Download it there first. Text that the AI wrote is always shown before it is inserted. Changed or missing numbers are named.
- Add names that are written wrongly to **My words**.
- If Windows does not allow the insertion, or if the field is a password field, nothing is typed. The reason is shown, and the text is copied, so you can paste it yourself with Ctrl + V.

## Transcribe
Add files or a folder, choose the language, and select **Transcribe**. Click a time to hear that part. Correct the text, name the speakers, then save as Word, PDF, text, Excel, CSV, Markdown, JSON, SRT, VTT or ASS. A part that the computer did not understand well is marked "Not clear. Listen again."

**Record** needs your confirmation that everybody who is recorded knows and agrees. After a crash, the recording is offered again.

## Voice generator, Clean audio, Convert audio
Every result is a new file. Originals are never changed. Files from the voice generator carry "(AI voice)" in their name and a note in their details.

## Administrators
Access: the right "Vox Studio" in Settings. Files are written to the output folder of the employee, or to the DataHub workspace if the employee selects **Use DataHub**. The NAS rules of the other applications apply.

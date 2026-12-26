# Vox Studio: status, models, measurements, limits

## Features against the 23 requested modules
| Module | Status |
|---|---|
| Voice Flow (voice typing) | Ready. Insertion was tested in Wine only, not on a real Windows PC |
| Audio Transcription | Ready |
| Live Transcription | Ready for the microphone, one part after each pause. Computer sound is not recorded |
| Voice Generator, Voice Library | Ready: English and Hindi voices, favourites. Marathi is read by a Hindi voice |
| Audio Enhancement | Ready: noise removal and voice level |
| Audio Converter, Audio Compressor | Ready: MP3, WAV, FLAC, OGG. M4A only if Windows offers the encoder |
| Model Manager | Ready |
| Subtitle Studio | Partly: text correction and SRT, VTT, ASS export. Times cannot be edited |
| Meeting Intelligence | Partly: speakers are separated. Summaries and tasks are not built |
| Settings, Activity Center | Partly: inside each tool, and in the Activity page of the suite |
| Audio Translation | Partly: only dictated text can be translated (with the free AI) |
| Voice Cloning, Designer, Changer, Dubbing, Audio Editor, Podcast, Audiobook, Vocal Separator, Automation | Not built. The application does not show them |

## Models
| Model | Use | Languages tested by us | License |
|---|---|---|---|
| Whisper large-v3-turbo (int8) | Speech to text | English, Hindi, Marathi, with computer voices | MIT |
| Whisper base (int8) | Speech to text | English | MIT |
| Kokoro 82M v1.0 (int8) | Text to speech | English, Hindi; Marathi with a Hindi voice | Apache 2.0 |
| pyannote segmentation 3.0, 3D-Speaker ERes2Net | Speakers | English | MIT, Apache 2.0 |
| DPDFNet 2 48 kHz | Noise | English | Apache 2.0 |
| Silero VAD (part of the application) | Finds speech | | MIT |

Other parts: sherpa-onnx (Apache 2.0), ONNX Runtime (MIT), koffi (MIT), mediabunny and its MP3 and FLAC encoders (MPL 2.0; they contain LAME, LGPL, and libFLAC, BSD), CMU Pronouncing Dictionary package (ISC), tar-stream and unbzip2-stream (MIT).

## Measurements
Four cores of a Xeon at 2.1 GHz without a graphics card. The sound was made by computer voices. An i5-8350U was not measured.

| Work | Result |
|---|---|
| 17.7 s of English with two speakers, transcribed and separated | 9 to 10 s, loading included |
| 8 s of Hindi | about 4 s |
| Voice typing: text after stop | about 2 s |
| Rewriting with the free AI | 1 to 2 s per sentence, 5 s the first time, over a minute if the AI must first be read from a slow disk |
| First sound of a voice | 6 to 7 s for a sentence of 5 s |
| Noise removal | about 4 s for 8 s; the background fell from -38.5 dB to -91 dB |

## Tested on Windows parts
In Wine, with the packaged build: the voice engine writes and speaks text, and the keyboard bridge pastes Hindi text into Notepad, undoes it and recognises a password field. Wine has no UI Automation, so that one answer was replaced for the paste test. The window of the application does not open in this Wine, also in the version before Vox Studio, so the screens were tested in Electron on Linux only.

## Limits
- Names are often written wrongly ("Phalke" becomes "Falke"). Use My words. Hindi and Marathi have small spelling faults.
- Real human speech in Hindi and Marathi, a real microphone, and real meetings were not tested.
- Times belong to parts of up to 14 seconds, not to single words. Times inside a long subtitle are estimates.
- "Not clear" is a rule about repetition and speed. The model gives no confidence value.
- Shortcuts for the voice typing can be changed. Ctrl+Shift+R, T and V work inside Vox Studio and are fixed.

## Security
- Sound, text and voices stay on the computer. The models are downloaded from fixed GitHub addresses; size and SHA-256 are checked.
- Transcripts and history are encrypted with the Windows account and separated by employee. Logs hold no text.
- The microphone opens only after a click or the shortcut, and the recording is always visible.
- Insertion is refused for password fields, for programs with administrator rights, and whenever Windows does not answer clearly.
- Voice cloning does not exist in this version.

## Going back
The state before Vox Studio is the Git tag `pre-vox`. Vox Studio adds files only below `workspace/vox` and in the model folder of the user data. The older version ignores them.

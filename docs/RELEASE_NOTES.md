## New in 8.2.3

Mail Studio is redesigned for large runs of 10,000 letters or more:

- Your own message template, with a preview for each student.
- **Match & Validate** checks that each letter belongs to the right person, and catches wrong email addresses before anything is sent.
- A live report of what was sent, not sent, delivered and bounced, with export.

The live delivery and bounce report works only after an administrator sets up the mail server ([steps](https://github.com/Panyagitlog/6_Field_Lot_Lens_Source_v9/blob/main/docs/MAIL_STUDIO_SETUP.md)).

## Which file to download

| System | File |
|---|---|
| Windows 10 or 11, 64-bit | `Enrolment-Letter-Verifier-Setup-8.2.3.exe` |
| Ubuntu, Debian, Linux Mint, 64-bit | `LotLens-8.2.3-amd64.deb` |
| Other Linux, 64-bit | `LotLens-8.2.3-x86_64.AppImage` |

**Windows:** the installer has no digital signature yet, so Windows may show "Windows protected your PC". Check that you downloaded it from this page, then choose **More info**, then **Run anyway**.

**Ubuntu or Debian:** open a terminal in the download folder and run `sudo apt install ./LotLens-8.2.3-amd64.deb`. Then open **6 Field Lot Lens** from the applications list.

**AppImage:** run `chmod +x LotLens-8.2.3-x86_64.AppImage`, then open the file. On Ubuntu 24.04 and later use the DEB package instead, because Ubuntu blocks the AppImage's security sandbox.

You need your existing account to sign in. On Linux, typing dictated text into other programs is not available, and updates are installed by downloading the new package.

`SHA256SUMS.txt` lists the checksum of each file.

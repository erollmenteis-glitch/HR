ZKBio CVSecurity -> HR system: check-in / check-out sync
=========================================================

Runs on a Windows (or Linux / Mac) computer in the school that can open the ZKBio CVSecurity web page.

1. In ZKBio CVSecurity: System > Authority Management > API Authorization > New.
   Copy the Client Secret / API token. (This menu only appears when the ZKBio API licence is activated.)
2. Install Node.js (LTS) from https://nodejs.org on that computer.
3. Put these files in one folder, e.g. C:\zkbio-sync :
     zkbio-sync.js, start-sync.bat, test-connection.bat,
     zkbio-sync-config.json   (downloaded from HR system > Attendance > ZKBio connection)
4. Double-click test-connection.bat - it checks the ZKBio API and the HR login and saves nothing.
5. Double-click start-sync.bat - it syncs now and then every few minutes. Keep the window open.
   To start it automatically: Windows Task Scheduler > Create Basic Task > "When the computer starts"
   > Start a program > start-sync.bat (Start in: the folder).

The ZKBio person ID must be the Staff ID in the HR system (EIS545 or 545).
People who are not found are listed in HR system > Attendance > ZKBio connection, where HR can link them.

zkbio-sync-config.json contains a password: keep it only on this computer.

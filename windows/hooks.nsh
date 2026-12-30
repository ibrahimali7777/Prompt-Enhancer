; Lets a running island quit by itself first, so it gives its strip of the screen back.
!macro NSIS_HOOK_PREUNINSTALL
  ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --quit'
  Sleep 800
!macroend

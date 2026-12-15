; Explorer integration, added by the installer and removed by the uninstaller.
;  - "Open in Tachypad" on the right-click menu of folders and of a folder's background.
;  - The preview pane shows .md files as text, using Windows' own text previewer, unless
;    another app has already set a previewer for .md (that one is left alone).
; Tachypad installs per user, so SHCTX is HKEY_CURRENT_USER.

!define TACHYPAD_PREVIEW_KEY "Software\Classes\.md\shellex\{8895b1c6-b41f-4c1c-a562-0d564250836f}"
!define TACHYPAD_TEXT_PREVIEWER "{1531d583-8375-4d3f-b5fb-d23bbd169f22}"

!macro TACHYPAD_FOLDER_VERB KEY
  WriteRegStr SHCTX "${KEY}" "" "Open in Tachypad"
  WriteRegStr SHCTX "${KEY}" "Icon" '"$INSTDIR\${MAINBINARYNAME}.exe",0'
  WriteRegStr SHCTX "${KEY}\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%V"'
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; The previous name's menu entries, so an upgrade doesn't leave both.
  DeleteRegKey SHCTX "Software\Classes\Directory\shell\Tachdown"
  DeleteRegKey SHCTX "Software\Classes\Directory\Background\shell\Tachdown"
  !insertmacro TACHYPAD_FOLDER_VERB "Software\Classes\Directory\shell\Tachypad"
  !insertmacro TACHYPAD_FOLDER_VERB "Software\Classes\Directory\Background\shell\Tachypad"
  ReadRegStr $0 SHCTX "${TACHYPAD_PREVIEW_KEY}" ""
  ${If} $0 == ""
    WriteRegStr SHCTX "${TACHYPAD_PREVIEW_KEY}" "" "${TACHYPAD_TEXT_PREVIEWER}"
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DeleteRegKey SHCTX "Software\Classes\Directory\shell\Tachypad"
  DeleteRegKey SHCTX "Software\Classes\Directory\Background\shell\Tachypad"
  ReadRegStr $0 SHCTX "${TACHYPAD_PREVIEW_KEY}" ""
  ${If} $0 == "${TACHYPAD_TEXT_PREVIEWER}"
    DeleteRegKey SHCTX "${TACHYPAD_PREVIEW_KEY}"
  ${EndIf}
!macroend

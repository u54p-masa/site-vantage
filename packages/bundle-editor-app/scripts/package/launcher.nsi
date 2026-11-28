; 配布物の外側の exe(詳細設計 §3.18.1・§5.28.1)。初回だけ %LOCALAPPDATA%\bundle-editor\app-<APP_ID> へ展開して残し、2 回目からは展開せずに中の exe を起こす。
; makensis へ -D で渡すもの: APP_ID・APP_VERSION・APP_VERSION4・APP_ARCHIVE・APP_FILE_COUNT・APP_BYTES・SPLASH_IMAGE・OUT_FILE・STDUTILS_NSH。
; 展開は tmp-<pid> で行って最後に改名する(途中で落ちても app-<APP_ID> は現れない)。展開の間は .lock を開いたままにして、別の exe の掃除の改名を失敗させる。
Unicode true
SetCompressor zlib
CRCCheck off
WindowIcon Off
AutoCloseWindow True
RequestExecutionLevel user
ShowInstDetails nevershow
FileBufSize 64
Name "bundle-editor"
BrandingText "bundle-editor ${APP_VERSION}"
OutFile "${OUT_FILE}"
VIProductVersion "${APP_VERSION4}"
VIAddVersionKey /LANG=1033 "ProductName" "bundle-editor"
VIAddVersionKey /LANG=1033 "ProductVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1033 "FileDescription" "bundle-editor"
VIAddVersionKey /LANG=1033 "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1033 "LegalCopyright" "bundle-editor"

!include LogicLib.nsh
!include x64.nsh
!include FileFunc.nsh
!include "${STDUTILS_NSH}"

!define APP_EXE "bundle-editor.exe"
!define READY_MARK ".extracted"

Var Root
Var Pid
Var Work
Var Lock
Var Retired
Var SplashShown

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "bundle-editor は 64 ビット版の Windows でだけ動きます。"
    SetErrorLevel 1
    Quit
  ${EndIf}
  SetShellVarContext current
  StrCpy $Root "$LOCALAPPDATA\bundle-editor"
  StrCpy $INSTDIR "$Root\app-${APP_ID}"
  System::Call 'kernel32::GetCurrentProcessId()i.r0'
  StrCpy $Pid $0
  StrCpy $Retired 0
  StrCpy $SplashShown 0
  ; 展開が要らないときは窓も画像も出さない(.onGUIInit は silent では呼ばれない)。
  Call IsReady
  Pop $0
  ${If} $0 == 1
    SetSilent silent
  ${EndIf}
FunctionEnd

Function .onGUIInit
  InitPluginsDir
  File /oname=$PLUGINSDIR\splash.bmp "${SPLASH_IMAGE}"
  BgImage::SetBg $PLUGINSDIR\splash.bmp
  BgImage::Redraw
  StrCpy $SplashShown 1
FunctionEnd

; $INSTDIR が展開を終えたフォルダなら 1、そうでなければ 0 を積む。
Function IsReady
  ${If} ${FileExists} "$INSTDIR\${READY_MARK}"
  ${AndIf} ${FileExists} "$INSTDIR\${APP_EXE}"
    Push 1
  ${Else}
    Push 0
  ${EndIf}
FunctionEnd

Function CloseSplash
  ${If} $SplashShown == 1
    BgImage::Destroy
    StrCpy $SplashShown 0
  ${EndIf}
FunctionEnd

; 積まれたフォルダを del-<pid>-<n> へ改名してから消す。使用中のフォルダは改名が失敗するので、中身に触らず黙って次回へ送る。
Function Retire
  Exch $R0
  Push $R1
  IntOp $Retired $Retired + 1
  StrCpy $R1 "$Root\del-$Pid-$Retired"
  ClearErrors
  Rename "$R0" "$R1"
  ${IfNot} ${Errors}
    RMDir /r "$R1"
  ${EndIf}
  ClearErrors
  Pop $R1
  Pop $R0
FunctionEnd

; 展開に失敗したときの終わり方。
Function FailExtract
  ${If} $Lock != ""
    FileClose $Lock
  ${EndIf}
  Call CloseSplash
  SetOutPath "$EXEDIR"
  RMDir /r "$Work"
  MessageBox MB_OK|MB_ICONSTOP "bundle-editor を展開できませんでした。ディスクの空きを確かめて、もう一度起こしてください。$\r$\n$Root"
  SetErrorLevel 1
  Quit
FunctionEnd

Function Extract
  StrCpy $Work "$Root\tmp-$Pid"
  ; 印の無い同じ版のフォルダ(手で消しかけたものなど)を先にどける。
  ${If} ${FileExists} "$INSTDIR\*.*"
    Push "$INSTDIR"
    Call Retire
  ${EndIf}
  RMDir /r "$Work"
  CreateDirectory "$Work"
  ClearErrors
  FileOpen $Lock "$Work\.lock" w
  ${If} ${Errors}
    StrCpy $Lock ""
    Call FailExtract
  ${EndIf}
  SetOutPath "$Work"
  SetOverwrite try
  ClearErrors
  SetCompress off
  File /oname=$Work\.payload.7z "${APP_ARCHIVE}"
  SetCompress auto
  SetOverwrite on
  ${If} ${Errors}
    Call FailExtract
  ${EndIf}
  Nsis7z::Extract "$Work\.payload.7z"
  Delete "$Work\.payload.7z"
  ; Nsis7z は失敗を返さないので、ファイルの数(.lock の分を足す)と合計の大きさで確かめる。
  ${GetSize} "$Work" "/S=0B /G=1" $R1 $R2 $R3
  IntOp $R3 ${APP_FILE_COUNT} + 1
  ${If} $R2 != $R3
  ${OrIf} $R1 != "${APP_BYTES}"
    Call FailExtract
  ${EndIf}
  FileOpen $R1 "$Work\${READY_MARK}" w
  FileWrite $R1 "${APP_ID}"
  FileClose $R1
  FileClose $Lock
  Delete "$Work\.lock"
  ; 改名の前に cwd を外す。ウイルス対策が掴んでいる間は改名が失敗するので、間を置いてやり直す。
  SetOutPath "$EXEDIR"
  StrCpy $R1 0
  ${Do}
    ClearErrors
    Rename "$Work" "$INSTDIR"
    ${IfNot} ${Errors}
      Return
    ${EndIf}
    ; 別の起動が先に終えていれば、それを使って自分の分を捨てる。
    Call IsReady
    Pop $0
    ${If} $0 == 1
      RMDir /r "$Work"
      Return
    ${EndIf}
    IntOp $R1 $R1 + 1
    ${If} $R1 >= 20
      ${Break}
    ${EndIf}
    Sleep 500
  ${Loop}
  ; 改名できないまま。展開は済んでいるのでそのまま起こす(残ったフォルダは次回の掃除が消す)。
  StrCpy $INSTDIR "$Work"
FunctionEnd

; 今の版のほかのフォルダを消す(app-*・tmp-* は改名できるものだけ。del-* は改名に成功した後の残り)。
Function CleanOthers
  ClearErrors
  FindFirst $R1 $R2 "$Root\*"
  ${DoUntil} $R2 == ""
    StrCpy $R3 "$Root\$R2"
    StrCpy $R4 $R2 4
    ${If} ${FileExists} "$R3\*.*"
    ${AndIf} $R3 != "$INSTDIR"
    ${AndIf} $R2 != "."
    ${AndIf} $R2 != ".."
      ${If} $R4 == "app-"
      ${OrIf} $R4 == "tmp-"
        Push "$R3"
        Call Retire
      ${ElseIf} $R4 == "del-"
        RMDir /r "$R3"
      ${EndIf}
    ${EndIf}
    ClearErrors
    FindNext $R1 $R2
  ${Loop}
  FindClose $R1
  ClearErrors
FunctionEnd

Section
  ${If} $SplashShown == 1
    HideWindow
  ${EndIf}
  Call IsReady
  Pop $0
  ${If} $0 != 1
    Call Extract
  ${EndIf}
  Call CleanOthers

  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_DIR", "$EXEDIR").r0'
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_FILE", "$EXEPATH").r0'
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_APP_FILENAME", "bundle-editor").r0'
  ${StdUtils.GetAllParameters} $R0 0
  Call CloseSplash

  ; cwd は起こしたアプリのフォルダ(使用中の間は掃除の改名が失敗する)。
  SetOutPath "$INSTDIR"
  ClearErrors
  ExecWait '"$INSTDIR\${APP_EXE}" $R0' $0
  ${If} ${Errors}
    SetOutPath "$EXEDIR"
    MessageBox MB_OK|MB_ICONSTOP "bundle-editor を起こせませんでした。もう一度起こしてください。$\r$\n$INSTDIR"
    SetErrorLevel 1
    Quit
  ${EndIf}
  SetErrorLevel $0
  SetOutPath "$EXEDIR"
SectionEnd

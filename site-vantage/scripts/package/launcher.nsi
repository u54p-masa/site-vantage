; 配布物の外側の exe(詳細設計 §1.6)。初回だけ %LOCALAPPDATA%\site-vantage\app-<APP_ID> へ展開して残し、2 回目からは展開せずに中の exe を起こす。
; makensis へ -D で渡すもの: APP_ID・APP_VERSION・APP_VERSION4・APP_ARCHIVE・APP_FILE_COUNT・APP_BYTES・SPLASH_IMAGE・SPLASH_ALPHA・OUT_FILE・STDUTILS_NSH。
; 展開は tmp-<pid> で行って最後に改名する(途中で落ちても app-<APP_ID> は現れない)。展開の間は .lock を開いたままにして、別の exe の掃除の改名を失敗させる。
Unicode true
SetCompressor zlib
CRCCheck off
WindowIcon Off
AutoCloseWindow True
RequestExecutionLevel user
ShowInstDetails nevershow
FileBufSize 64
Name "site-vantage"
BrandingText "site-vantage ${APP_VERSION}"
OutFile "${OUT_FILE}"
VIProductVersion "${APP_VERSION4}"
VIAddVersionKey /LANG=1033 "ProductName" "site-vantage"
VIAddVersionKey /LANG=1033 "ProductVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1033 "FileDescription" "site-vantage"
VIAddVersionKey /LANG=1033 "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1033 "LegalCopyright" "site-vantage"

!include LogicLib.nsh
!include x64.nsh
!include FileFunc.nsh
!include "${STDUTILS_NSH}"

!define APP_EXE "site-vantage.exe"
!define READY_MARK ".extracted"

Var Root
Var Pid
Var Work
Var Lock
Var Retired
Var SplashShown

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "site-vantage は 64 ビット版の Windows でだけ動きます。"
    SetErrorLevel 1
    Quit
  ${EndIf}
  SetShellVarContext current
  StrCpy $Root "$LOCALAPPDATA\site-vantage"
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

!define SPLASH_W 420
!define SPLASH_H 200
!define SPLASH_BYTES 336000 ; 420 × 200 × 4

Function .onGUIInit
  InitPluginsDir
  File /oname=$PLUGINSDIR\splash.bmp "${SPLASH_IMAGE}"
  File /oname=$PLUGINSDIR\splash.bgra "${SPLASH_ALPHA}"
  BgImage::SetBg $PLUGINSDIR\splash.bmp
  BgImage::Redraw
  ; 背景の窓(クラス NSISBGImage。全画面で地は黒、画像の地も黒)をロゴの大きさに縮めて画面の中央に置き、ピクセルごとのアルファ(splash.bgra)で
  ; UpdateLayeredWindow に描かせて、ロゴの形と影だけを画面に出す(2026-11-07 ユーザー指示。詳細設計 §1.6)。透過した所はクリックも通す。
  ; アルファで出せなければ黒の色キーの透過(縁が黒ににじむ)、窓が見つからなければ黒の地のまま出す。
  FindWindow $0 "NSISBGImage"
  ${If} $0 != 0
    System::Call 'user32::GetWindowLongW(i r0, i -20)i.r1'
    IntOp $1 $1 | 0x80000
    System::Call 'user32::SetWindowLongW(i r0, i -20, i r1)'
    Call ShowAlphaSplash
    Pop $1
    ${If} $1 != 1
      System::Call 'user32::SetLayeredWindowAttributes(i r0, i 0, i 0, i 1)'
      BgImage::Redraw
    ${EndIf}
  ${EndIf}
  StrCpy $SplashShown 1
FunctionEnd

; $0 の背景の窓を ${SPLASH_W} × ${SPLASH_H} で画面の中央に置き、$PLUGINSDIR\splash.bgra(premultiplied BGRA、上の行から)を 32 ビットの DIB に読んで
; UpdateLayeredWindow(ULW_ALPHA、AC_SRC_ALPHA)で出す。出せたら 1、途中で失敗したら 0 を積む(呼び手が色キーの透過に落とす)。
Function ShowAlphaSplash
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  Push $R6
  Push $R7
  Push $R8
  Push $R9
  StrCpy $R9 0
  ; 画面の中央へ(SWP_NOZORDER | SWP_NOACTIVATE)。
  System::Call 'user32::GetSystemMetrics(i 0)i.R0'
  System::Call 'user32::GetSystemMetrics(i 1)i.R1'
  IntOp $R0 $R0 - ${SPLASH_W}
  IntOp $R0 $R0 / 2
  IntOp $R1 $R1 - ${SPLASH_H}
  IntOp $R1 $R1 / 2
  System::Call 'user32::SetWindowPos(p r0, p 0, i R0, i R1, i ${SPLASH_W}, i ${SPLASH_H}, i 0x14)'
  ; BITMAPINFOHEADER(高さを負にして上の行から)と 32 ビットの DIB。
  System::Call '*(i 40, i ${SPLASH_W}, i -${SPLASH_H}, &i2 1, &i2 32, i 0, i ${SPLASH_BYTES}, i 0, i 0, i 0, i 0)p.R2'
  System::Call 'user32::GetDC(p 0)p.R3'
  System::Call 'gdi32::CreateDIBSection(p R3, p R2, i 0, *p .R4, p 0, i 0)p.R5'
  ${If} $R5 P<> 0
    ; 画素を DIB へ読む(GENERIC_READ・FILE_SHARE_READ・OPEN_EXISTING・FILE_ATTRIBUTE_NORMAL)。
    System::Call 'kernel32::CreateFileW(w "$PLUGINSDIR\splash.bgra", i 0x80000000, i 1, p 0, i 3, i 0x80, p 0)p.R6'
    System::Call 'kernel32::ReadFile(p R6, p R4, i ${SPLASH_BYTES}, *i .R7, p 0)i.R8'
    System::Call 'kernel32::CloseHandle(p R6)'
    ${If} $R8 <> 0
    ${AndIf} $R7 = ${SPLASH_BYTES}
      System::Call 'gdi32::CreateCompatibleDC(p R3)p.R6'
      System::Call 'gdi32::SelectObject(p R6, p R5)p.R7'
      ; SIZE・POINT・BLENDFUNCTION(AC_SRC_OVER, 0, 255, AC_SRC_ALPHA)。
      System::Call '*(i ${SPLASH_W}, i ${SPLASH_H})p.R8'
      System::Call '*(i 0, i 0)p.R0'
      System::Call '*(&i1 0, &i1 0, &i1 255, &i1 1)p.R1'
      System::Call 'user32::UpdateLayeredWindow(p r0, p 0, p 0, p R8, p R6, p R0, i 0, p R1, i 2)i.R9'
      System::Free $R8
      System::Free $R0
      System::Free $R1
      System::Call 'gdi32::SelectObject(p R6, p R7)'
      System::Call 'gdi32::DeleteDC(p R6)'
    ${EndIf}
    System::Call 'gdi32::DeleteObject(p R5)'
  ${EndIf}
  System::Call 'user32::ReleaseDC(p 0, p R3)'
  System::Free $R2
  ${If} $R9 <> 0
    StrCpy $R9 1
  ${EndIf}
  Pop $R8
  Pop $R7
  Pop $R6
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
  Exch $R9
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
  MessageBox MB_OK|MB_ICONSTOP "site-vantage を展開できませんでした。ディスクの空きを確かめて、もう一度起こしてください。$\r$\n$Root"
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
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_APP_FILENAME", "site-vantage").r0'
  ${StdUtils.GetAllParameters} $R0 0
  Call CloseSplash

  ; cwd は起こしたアプリのフォルダ(使用中の間は掃除の改名が失敗する)。
  SetOutPath "$INSTDIR"
  ClearErrors
  ExecWait '"$INSTDIR\${APP_EXE}" $R0' $0
  ${If} ${Errors}
    SetOutPath "$EXEDIR"
    MessageBox MB_OK|MB_ICONSTOP "site-vantage を起こせませんでした。もう一度起こしてください。$\r$\n$INSTDIR"
    SetErrorLevel 1
    Quit
  ${EndIf}
  SetErrorLevel $0
  SetOutPath "$EXEDIR"
SectionEnd

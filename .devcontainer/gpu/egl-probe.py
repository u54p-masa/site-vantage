#!/usr/bin/env python3
"""Chrome を介さず Mesa の EGL を直接初期化して GL_RENDERER を読む(切り分け用。rvc の .devcontainer/gpu/ から写した。README.md §2.1)。

eglinfo / es2_info(mesa-utils)はイメージに入れていないので、ctypes で libEGL.so.1 / libGLESv2.so.2 を叩く。
プラットフォームは Mesa 任せ(eglGetDisplay(EGL_DEFAULT_DISPLAY))なので、環境変数 EGL_PLATFORM / DISPLAY /
WAYLAND_DISPLAY / GALLIUM_DRIVER / LD_LIBRARY_PATH の影響をそのまま受ける。

  python3 .devcontainer/gpu/egl-probe.py                       # 呼び出し元の環境変数のまま
  EGL_PLATFORM=surfaceless python3 .devcontainer/gpu/egl-probe.py
  EGL_LOG_LEVEL=debug python3 .devcontainer/gpu/egl-probe.py   # Mesa がどのプラットフォームを選んだかを出す

WSL2 で渡し物(/dev/dxg, /usr/lib/wsl/lib, GALLIUM_DRIVER=d3d12)が揃っていれば
`GL_RENDERER=D3D12 (NVIDIA GeForce RTX ...)` を返す。ここが D3D12 なのに Chrome だけ落ちるなら、
原因は Mesa ではなく Chrome の起動条件(WAYLAND_DISPLAY の混入・ANGLE の引数)にある。
"""
import ctypes
import sys

EGL_VENDOR, EGL_VERSION = 0x3053, 0x3054
EGL_SURFACE_TYPE, EGL_PBUFFER_BIT = 0x3033, 0x0001
EGL_RENDERABLE_TYPE, EGL_OPENGL_ES3_BIT = 0x3040, 0x0040
EGL_NONE, EGL_OPENGL_ES_API, EGL_CONTEXT_CLIENT_VERSION = 0x3038, 0x30A0, 0x3098
GL_RENDERER, GL_VERSION = 0x1F01, 0x1F02


def main():
    try:
        egl = ctypes.CDLL("libEGL.so.1")
        gles = ctypes.CDLL("libGLESv2.so.2")
    except OSError as e:
        print(f"egl-probe: ライブラリを開けない: {e}")
        return 2
    egl.eglGetDisplay.restype = ctypes.c_void_p
    egl.eglGetDisplay.argtypes = [ctypes.c_void_p]
    egl.eglInitialize.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_int), ctypes.POINTER(ctypes.c_int)]
    egl.eglQueryString.restype = ctypes.c_char_p
    egl.eglQueryString.argtypes = [ctypes.c_void_p, ctypes.c_int]
    egl.eglChooseConfig.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_int), ctypes.POINTER(ctypes.c_void_p), ctypes.c_int, ctypes.POINTER(ctypes.c_int)]
    egl.eglBindAPI.argtypes = [ctypes.c_uint]
    egl.eglCreateContext.restype = ctypes.c_void_p
    egl.eglCreateContext.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_int)]
    egl.eglMakeCurrent.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p]
    egl.eglGetError.restype = ctypes.c_int
    gles.glGetString.restype = ctypes.c_char_p

    disp = egl.eglGetDisplay(None)  # EGL_DEFAULT_DISPLAY
    major, minor = ctypes.c_int(), ctypes.c_int()
    if not egl.eglInitialize(disp, ctypes.byref(major), ctypes.byref(minor)):
        print(f"egl-probe: eglInitialize 失敗 (EGL error 0x{egl.eglGetError():x})。EGL_LOG_LEVEL=debug で理由を出す")
        return 1
    print(f"egl-probe: EGL {major.value}.{minor.value} vendor={egl.eglQueryString(disp, EGL_VENDOR).decode()} version={egl.eglQueryString(disp, EGL_VERSION).decode()}")

    attrs = (ctypes.c_int * 5)(EGL_RENDERABLE_TYPE, EGL_OPENGL_ES3_BIT, EGL_SURFACE_TYPE, EGL_PBUFFER_BIT, EGL_NONE)
    cfg, n = (ctypes.c_void_p * 1)(), ctypes.c_int()
    if not egl.eglChooseConfig(disp, attrs, cfg, 1, ctypes.byref(n)) or n.value == 0:
        print(f"egl-probe: eglChooseConfig がコンフィグを返さない (EGL error 0x{egl.eglGetError():x})")
        return 1
    egl.eglBindAPI(EGL_OPENGL_ES_API)
    ctx = egl.eglCreateContext(disp, cfg[0], None, (ctypes.c_int * 3)(EGL_CONTEXT_CLIENT_VERSION, 3, EGL_NONE))
    if not ctx:
        print(f"egl-probe: eglCreateContext 失敗 (EGL error 0x{egl.eglGetError():x})")
        return 1
    if not egl.eglMakeCurrent(disp, None, None, ctx):  # サーフェスレスで current にする
        print(f"egl-probe: eglMakeCurrent 失敗 (EGL error 0x{egl.eglGetError():x})")
        return 1
    print(f"egl-probe: GL_RENDERER={gles.glGetString(GL_RENDERER).decode()}")
    print(f"egl-probe: GL_VERSION={gles.glGetString(GL_VERSION).decode()}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

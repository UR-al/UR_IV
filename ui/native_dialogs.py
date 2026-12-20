"""Theme-aware desktop chrome/dialogs without creating a WebEngine instance.

무엇이 여기 있나
- ``apply_native_shell_theme`` — 메인 창(QSS · 스택 · WebEngine 바탕 · Windows 제목 표시줄)을 지금 테마로.
- ``apply_window_titlebar_theme`` / ``theme_native_window`` — Windows DWM 제목 표시줄을 테마의 밝기·색으로.
  예전엔 앱 안은 다크 테마인데 창·다이얼로그의 제목 표시줄만 시스템 설정(대개 흰색)을 따라 번쩍였다.
- ``ExitConfirmDialog`` / ``confirm_app_exit`` — 종료 확인 창. 예전 QMessageBox 는 영어 Yes/No 회색 버튼 두
  개에 강조색도 위계도 없어 '시스템 기본 창'처럼 보였다. 지금은 테마 색표(get_theme_manager)에서 바로 그린
  카드 — 강조색 주 버튼 '종료', 보조 버튼 '취소', Enter·Esc = 취소(기본값은 예전처럼 취소). 열 때마다 **지금** 색표를 읽으므로
  설정에서 테마·강조색을 바꾼 직후에도(재시작 없이) 같은 색으로 뜬다.

Vue 가 멈추거나 아직 안 떴어도 종료 확인은 떠야 하므로(창을 닫는 가장 흔한 이유가 그것이다) 이 창은
WebEngine·브리지에 기대지 않는 순수 Qt 다.
"""
import ctypes
import sys
from functools import lru_cache
from pathlib import Path

from PyQt6.QtCore import QEvent, QObject, QPoint, QRectF, Qt, QThread
from PyQt6.QtGui import QColor, QGuiApplication, QImage, QLinearGradient, QPainter, QPainterPath, QPen
from PyQt6.QtWidgets import (
    QApplication, QDialog, QFileDialog, QFrame, QGraphicsDropShadowEffect, QHBoxLayout, QInputDialog, QLabel,
    QMessageBox, QPushButton, QSizePolicy, QVBoxLayout, QWidget,
)

from core.theme_presets import readable_text
from utils.theme_manager import get_theme_manager


def dialog_parent(parent):
    """Use the owning top-level window, never a WebChannel QObject as QWidget."""
    current = parent
    while current is not None:
        if isinstance(current, QWidget):
            return current.window()
        try:
            current = current.parent()
        except (AttributeError, RuntimeError):
            break
    app = QApplication.instance()
    return QApplication.activeWindow() if isinstance(app, QApplication) else None


def start_directory(current: str) -> str:
    candidate = Path(str(current or '')).expanduser() if current else Path.home()
    try:
        while not candidate.is_dir() and candidate.parent != candidate:
            candidate = candidate.parent
        return str(candidate.resolve()) if candidate.is_dir() else str(Path.home())
    except (OSError, ValueError):
        return str(Path.home())


# ── Windows 제목 표시줄(DWM) ────────────────────────────────────────────────

#: DWMWINDOWATTRIBUTE — 20 은 Windows 10 20H1+ / 11, 19 는 그 이전 빌드의 같은 값.
_DWMWA_USE_IMMERSIVE_DARK_MODE = 20
_DWMWA_USE_IMMERSIVE_DARK_MODE_LEGACY = 19
#: Windows 11(22000+) 전용 — 테두리·제목 줄 바탕·제목 글자색. Windows 10 은 조용히 실패(E_INVALIDARG)한다.
_DWMWA_BORDER_COLOR = 34
_DWMWA_CAPTION_COLOR = 35
_DWMWA_TEXT_COLOR = 36

_dwm_set_attribute = None


def _dwm_setter():
    """``DwmSetWindowAttribute`` — Windows 가 아니거나 dwmapi 가 없으면 None."""
    global _dwm_set_attribute
    if _dwm_set_attribute is None:
        if sys.platform != 'win32':
            _dwm_set_attribute = False
        else:
            try:
                from ctypes import wintypes
                fn = ctypes.windll.dwmapi.DwmSetWindowAttribute
                fn.argtypes = (wintypes.HWND, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD)
                fn.restype = ctypes.c_long
                _dwm_set_attribute = fn
            except (AttributeError, OSError):
                _dwm_set_attribute = False
    return _dwm_set_attribute or None


def _colorref(hex_color: str) -> int:
    """'#RRGGBB' → Win32 COLORREF(0x00BBGGRR)."""
    h = str(hex_color).lstrip('#')
    if len(h) == 3:
        h = ''.join(ch * 2 for ch in h)
    r, g, b = (int(h[i:i + 2], 16) for i in (0, 2, 4))
    return r | (g << 8) | (b << 16)


def apply_window_titlebar_theme(widget, theme=None) -> bool:
    """창의 Windows 제목 표시줄을 테마의 밝기(다크/라이트)와 색에 맞춘다.

    - 다크 테마면 immersive dark mode(흰 제목 줄이 번쩍이지 않게), 라이트 테마면 끈다 —
      시스템이 다크 모드여도 와시·글레이셔 창은 밝은 제목 줄이어야 한다.
    - Windows 11 은 제목 줄 바탕/글자/테두리까지 테마 색으로 칠한다(Windows 10 은 무시).
    - 네이티브 창이 아직 없으면(보이기 전) 만들지 않고 False — ``theme_native_window`` 가 Show 때 다시 부른다.
    - Windows 가 아니거나 offscreen 플랫폼(테스트)이면 아무것도 하지 않는다.
    """
    setter = _dwm_setter()
    if setter is None or not isinstance(widget, QWidget):
        return False
    try:
        if QGuiApplication.platformName() != 'windows':
            return False
        window = widget.window()
        if window.windowFlags() & Qt.WindowType.FramelessWindowHint:
            return False   # 제목 줄이 없다 — 칠할 것도 없다
        if window.windowHandle() is None:
            return False   # 아직 네이티브 창이 없다. winId() 로 억지로 만들지 않는다
        hwnd = int(window.winId())
    except RuntimeError:   # 이미 지워진 C++ 객체
        return False
    if not hwnd:
        return False
    colors = (theme or get_theme_manager()).get_colors()
    dark = ctypes.c_int(1 if colors.get('mode') != 'light' else 0)
    applied = False
    for attribute in (_DWMWA_USE_IMMERSIVE_DARK_MODE, _DWMWA_USE_IMMERSIVE_DARK_MODE_LEGACY):
        if setter(hwnd, attribute, ctypes.byref(dark), ctypes.sizeof(dark)) == 0:
            applied = True
            break
    for attribute, key in ((_DWMWA_CAPTION_COLOR, 'bg_primary'), (_DWMWA_TEXT_COLOR, 'text_primary'),
                           (_DWMWA_BORDER_COLOR, 'border_strong')):
        try:
            value = ctypes.c_uint(_colorref(colors[key]))
        except (KeyError, ValueError):
            continue
        setter(hwnd, attribute, ctypes.byref(value), ctypes.sizeof(value))
    return applied


class _TitlebarThemer(QObject):
    """창이 (다시) 네이티브 창을 얻는 순간 제목 표시줄을 칠한다 — Show/WinIdChange.

    Show 이벤트는 창이 화면에 나타나기 전에 온다(Qt show_helper) — 그래서 첫 프레임부터 테마 색이다.
    색은 이벤트 때마다 ``theme``(없으면 지금의 테마 관리자)에서 다시 읽는다.
    """

    def __init__(self, window, theme=None):
        super().__init__(window)
        self._theme = theme

    def set_theme(self, theme) -> None:
        self._theme = theme

    def eventFilter(self, obj, event):
        if event.type() in (QEvent.Type.Show, QEvent.Type.WinIdChange):
            apply_window_titlebar_theme(obj, self._theme)
        return False


def theme_native_window(widget, theme=None):
    """최상위 창/다이얼로그의 Windows 제목 표시줄을 테마에 맞춘다(지금 + 보일 때마다). 위젯을 돌려준다."""
    if not isinstance(widget, QWidget):
        return widget
    window = widget.window()
    themer = getattr(window, '_aistudio_titlebar_themer', None)
    if themer is None:
        themer = _TitlebarThemer(window, theme)
        window.installEventFilter(themer)
        window._aistudio_titlebar_themer = themer
    else:
        themer.set_theme(theme)
    apply_window_titlebar_theme(window, theme)
    return widget


def select_directory(parent, title: str, current: str = '') -> str | None:
    """A themed, parented Qt picker; no Windows shell/native modal dependency."""
    app = QApplication.instance()
    if not isinstance(app, QApplication) or QThread.currentThread() is not app.thread():
        raise RuntimeError('폴더 선택은 앱의 UI 스레드에서 열어야 합니다')
    dialog = QFileDialog(dialog_parent(parent))
    dialog.setOption(QFileDialog.Option.DontUseNativeDialog, True)
    dialog.setOption(QFileDialog.Option.ShowDirsOnly, True)
    dialog.setFileMode(QFileDialog.FileMode.Directory)
    dialog.setAcceptMode(QFileDialog.AcceptMode.AcceptOpen)
    dialog.setWindowTitle(str(title or '폴더 선택'))
    dialog.setDirectory(start_directory(current))
    theme = get_theme_manager()
    dialog.setStyleSheet(theme.get_stylesheet())
    theme_native_window(dialog, theme)
    dialog.setWindowModality(Qt.WindowModality.WindowModal)
    try:
        if dialog.exec() != QDialog.DialogCode.Accepted:
            return None
        selected = dialog.selectedFiles()
        return str(Path(selected[0]).resolve()) if selected and Path(selected[0]).is_dir() else None
    finally:
        dialog.deleteLater()


def apply_native_shell_theme(window, theme=None):
    theme = theme or get_theme_manager()
    background = theme.get_colors()['bg_primary']
    window.setStyleSheet(theme.get_stylesheet())
    stack = getattr(window, '_main_stack', None)
    if stack is not None:
        stack.setObjectName('aistudio_main_stack')
        # Scope to the stack itself: bare background rules recolor every button.
        stack.setStyleSheet(f'QStackedWidget#aistudio_main_stack {{ background: {background}; }}')
    viewer = getattr(window, 'vue_viewer', None)
    if viewer is not None:
        viewer.setObjectName('aistudio_vue_view')
        viewer.setStyleSheet(f'QWebEngineView#aistudio_vue_view {{ border: none; background: {background}; margin: 0; padding: 0; }}')
        viewer.page().setBackgroundColor(QColor(background))
    for name in ('web_tab', 'backend_ui_tab'):
        tab = getattr(window, name, None)
        if tab is not None and hasattr(tab, 'apply_theme'):
            tab.apply_theme()
    # 메인 창의 제목 표시줄도 같은 테마로 — 설정에서 테마를 바꾸면 이 함수가 다시 불려 바로 바뀐다.
    # theme 객체를 잡아 두지 않는다(None): 나중의 Show 도 그때의 테마 관리자를 읽게.
    if isinstance(window, QWidget):
        theme_native_window(window, None if theme is get_theme_manager() else theme)


@lru_cache(maxsize=1)
def _backdrop_image(preset: str) -> QImage:
    """Use the original theme artwork. A packaged install may have only Vite assets."""
    root = Path(__file__).resolve().parents[1]
    path = root / 'frontend' / 'src' / 'theme' / 'artworks' / f'{preset}.webp'
    if not path.is_file():
        path = next((root / 'frontend_dist' / 'assets').glob(f'{preset}-*.webp'), None)
    return QImage(str(path)) if path else QImage()


class BackdropFrame(QFrame):
    """Decorate only app-owned chrome, never the web page or its inputs."""

    def __init__(self, parent, *, card_theme=None):
        super().__init__(parent)
        self._card_theme = card_theme
        if card_theme is None:
            self.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Fixed)

    def paintEvent(self, event):
        super().paintEvent(event)
        theme = self._card_theme or get_theme_manager()
        amount = theme.backdrop_amount
        if not amount or not self.width():
            return
        image = _backdrop_image(theme.current_preset)
        if image.isNull():
            return
        rect = QRectF(self.rect())
        painter = QPainter(self)
        try:
            painter.setRenderHint(QPainter.RenderHint.SmoothPixmapTransform)
            if self._card_theme:
                path = QPainterPath()
                path.addRoundedRect(rect.adjusted(1, 1, -1, -1), 13, 13)
                painter.setClipPath(path)
            scale = max(rect.width() / image.width(), rect.height() / image.height())
            width, height = rect.width() / scale, rect.height() / scale
            source = QRectF(image.width() - width, (image.height() - height) / 2, width, height)
            painter.setOpacity(amount / 100)
            painter.drawImage(rect, image, source)
            if self._card_theme:
                # Keep the button row solid without a visible cut at its top.
                base = QColor(theme.get_colors()['bg_card'])
                gradient = QLinearGradient(rect.topLeft(), rect.bottomLeft())
                gradient.setColorAt(.76, base)
                base.setAlpha(0)
                gradient.setColorAt(0, base)
                painter.setOpacity(1)
                painter.fillRect(rect, gradient)
        finally:
            painter.end()


# ── 종료 확인 ──────────────────────────────────────────────────────────────

def _mix(color: str, base: str, amount: float) -> str:
    """``color`` 를 ``base`` 위에 ``amount``(0~1) 만큼 섞은 hex."""
    a, b = QColor(color), QColor(base)
    if not (a.isValid() and b.isValid()):
        return base
    t = max(0.0, min(1.0, float(amount)))
    mixed = QColor(
        round(a.red() * t + b.red() * (1 - t)),
        round(a.green() * t + b.green() * (1 - t)),
        round(a.blue() * t + b.blue() * (1 - t)),
    )
    return mixed.name()


#: 카드 위 비텍스트 요소(전원 기호 · '종료' 버튼 윤곽)가 지킬 최소 대비 — WCAG 1.4.11.
MIN_EXIT_GRAPHIC_CONTRAST = 3.0


def exit_card_accents(colors: dict) -> dict:
    """종료 카드에서 강조색으로 그리는 것들의 실제 색.

    프리셋 강조색은 카드 위에서 늘 3:1 을 넘어 **그대로** 쓴다. 사용자가 고른 강조색이 카드 밝기와
    가까우면(다크 카드에 #111111, 흰 카드에 #FFE600) 전원 기호가 사라지고 '종료' 버튼이 카드에 묻힌다.
    설정 색 입력은 낮은 대비를 경고만 하므로, 그때만 색상·채도는 두고 명도만 밀어(readable_text) 보이게 한다.
    버튼 **채움**은 그대로 둔다 — 글자 대비는 accent_fill/on_accent 가 이미 맞춘다.
    """
    dark = colors.get('mode') != 'light'
    disc = _mix(colors['accent'], colors['bg_card'], 0.16 if dark else 0.12)
    return {
        'disc': disc,
        'glyph': readable_text(colors['accent'], disc, MIN_EXIT_GRAPHIC_CONTRAST),
        # '취소'의 포커스 테두리(처음 포커스가 거기 있다)
        'focus_ring': readable_text(colors['accent'], colors['bg_card'], MIN_EXIT_GRAPHIC_CONTRAST),
        'confirm_border': readable_text(colors['accent_fill'], colors['bg_card'], MIN_EXIT_GRAPHIC_CONTRAST),
        'confirm_border_hover': readable_text(colors['accent_fill_hover'], colors['bg_card'],
                                              MIN_EXIT_GRAPHIC_CONTRAST),
    }


class _PowerGlyph(QWidget):
    """강조색 원판 위의 전원 기호 — 글꼴에 ⏻ 가 없어도 같은 모양이 나오게 직접 그린다."""

    def __init__(self, accent: str, disc: str, parent=None):
        super().__init__(parent)
        self._accent = QColor(accent)
        self._disc = QColor(disc)
        self.setFixedSize(40, 40)
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)

    def paintEvent(self, _event):
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing, True)
        painter.setPen(Qt.PenStyle.NoPen)
        painter.setBrush(self._disc)
        painter.drawEllipse(QRectF(0.5, 0.5, 39, 39))
        pen = QPen(self._accent, 2.2)
        pen.setCapStyle(Qt.PenCapStyle.RoundCap)
        painter.setPen(pen)
        painter.setBrush(Qt.BrushStyle.NoBrush)
        # 위쪽 80° 를 비운 고리(Qt 각도: 3시 = 0°, 반시계, 1/16 도 단위) + 가운데 세로 막대
        painter.drawArc(QRectF(11.5, 12.5, 17, 17), 130 * 16, 280 * 16)
        painter.drawLine(QPoint(20, 10), QPoint(20, 19))
        painter.end()


class ExitConfirmDialog(QDialog):
    """테마 색표로 그린 종료 확인 카드.

    - 열 때마다 ``theme.get_colors()`` 를 읽는다 → 설정에서 테마·강조색(themeOverrides)을 바꾼 직후에도 맞다.
    - 제목 표시줄 없는(frameless) 둥근 카드 — 시스템 제목 줄이 테마와 따로 노는 일이 없다. 카드를 끌어 옮길 수 있다.
    - 주 버튼 '종료'(강조 채움), 보조 버튼 '취소'. **기본 버튼(Enter)과 처음 포커스는 '취소'** — 예전
      QMessageBox 의 기본값 No 를 그대로 지킨다(실수로 누른 Enter 가 생성 중인 앱을 os._exit 로 끄지 않게).
      종료는 클릭하거나 Tab 으로 '종료'에 옮겨 Enter/Space. Esc · Alt+F4 는 취소.
    """

    TITLE = '앱을 종료할까요?'
    BODY = '설정과 대기열은 자동으로 저장됩니다.'
    CONFIRM_TEXT = '종료'
    CANCEL_TEXT = '취소'

    def __init__(self, parent=None, theme=None):
        super().__init__(dialog_parent(parent) if parent is not None else None)
        self._theme = theme or get_theme_manager()
        self._drag_origin = None
        colors = self._theme.get_colors()
        #: 이 창을 그린 색표(열 때의 테마) — 테스트·디버깅용 사본.
        self.colors = dict(colors)
        dark = colors.get('mode') != 'light'

        self.setObjectName('aistudioExitDialog')
        self.setWindowTitle('AI Studio Pro')
        self.setWindowFlags(Qt.WindowType.Dialog | Qt.WindowType.FramelessWindowHint)
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)
        self.setWindowModality(Qt.WindowModality.ApplicationModal)

        outer = QVBoxLayout(self)
        outer.setContentsMargins(28, 22, 28, 34)   # 그림자가 잘리지 않을 여백

        card = BackdropFrame(self, card_theme=self._theme)
        card.setObjectName('exitCard')
        self.card = card
        outer.addWidget(card)

        body = QVBoxLayout(card)
        body.setContentsMargins(22, 22, 22, 18)
        body.setSpacing(18)

        head = QHBoxLayout()
        head.setSpacing(14)
        accents = exit_card_accents(colors)
        #: 전원 기호 · '종료' 윤곽에 실제로 쓴 색(낮은 대비 강조색이면 명도를 민 값) — 테스트용.
        self.accents = accents
        self.glyph = _PowerGlyph(accents['glyph'], accents['disc'], card)
        head.addWidget(self.glyph, 0, Qt.AlignmentFlag.AlignTop)

        texts = QVBoxLayout()
        texts.setSpacing(5)
        self.title_label = QLabel(self.TITLE, card)
        self.title_label.setObjectName('exitTitle')
        self.body_label = QLabel(self.BODY, card)
        self.body_label.setObjectName('exitBody')
        self.body_label.setWordWrap(True)
        for label in (self.title_label, self.body_label):
            label.setTextFormat(Qt.TextFormat.PlainText)
            texts.addWidget(label)
        head.addLayout(texts, 1)
        body.addLayout(head)

        actions = QHBoxLayout()
        actions.setSpacing(8)
        actions.addStretch(1)
        self.cancel_button = QPushButton(self.CANCEL_TEXT, card)
        self.cancel_button.setObjectName('exitCancel')
        self.confirm_button = QPushButton(self.CONFIRM_TEXT, card)
        self.confirm_button.setObjectName('exitConfirm')
        # 둘 다 autoDefault — 포커스 받은 버튼이 Enter 를 받는다. (취소만 autoDefault 를 끄면 '취소'에
        # 포커스를 두고 Enter 를 눌러도 Enter 가 다이얼로그로 넘어가 기본 버튼 '종료'가 눌린다.)
        for button in (self.cancel_button, self.confirm_button):
            button.setAutoDefault(True)
            button.setCursor(Qt.CursorShape.PointingHandCursor)
            actions.addWidget(button)
        self.cancel_button.setDefault(True)
        body.addLayout(actions)

        self.cancel_button.clicked.connect(self.reject)
        self.confirm_button.clicked.connect(self.accept)

        shadow = QGraphicsDropShadowEffect(card)
        shadow.setBlurRadius(42)
        shadow.setOffset(0, 12)
        shadow.setColor(QColor(0, 0, 0, 150) if dark else QColor(40, 30, 20, 58))
        card.setGraphicsEffect(shadow)

        self.setStyleSheet(self._theme.get_stylesheet() + self.stylesheet_for(colors))
        self.setFixedWidth(452)

    @staticmethod
    def stylesheet_for(colors: dict) -> str:
        """카드 전용 QSS — 전역 QSS 뒤에 붙어 이 창의 위젯만 덮는다."""
        dark = colors.get('mode') != 'light'
        glow = _mix(colors['accent'], colors['bg_card'], 0.10 if dark else 0.07)
        accents = exit_card_accents(colors)
        return f"""
        QDialog#aistudioExitDialog {{ background: transparent; }}
        QFrame#exitCard {{
            background-color: qlineargradient(x1:0, y1:0, x2:0, y2:1,
                stop:0 {glow}, stop:0.55 {colors['bg_card']}, stop:1 {colors['bg_card']});
            border: 1px solid {colors['border_strong']};
            border-radius: 14px;
        }}
        QLabel#exitTitle {{
            color: {colors['text_primary']}; background: transparent;
            font-size: 12.5pt; font-weight: 600;
        }}
        QLabel#exitBody {{ color: {colors['text_secondary']}; background: transparent; font-size: 10pt; }}
        QPushButton#exitCancel {{
            background-color: {colors['bg_button']}; color: {colors['text_primary']};
            border: 1px solid {colors['border_strong']}; border-radius: 8px;
            padding: 7px 18px; min-width: 64px; min-height: 22px; font-weight: 500;
        }}
        QPushButton#exitCancel:hover {{ background-color: {colors['bg_button_hover']}; border-color: {colors['text_secondary']}; }}
        QPushButton#exitCancel:pressed {{ background-color: {colors['bg_button_pressed']}; }}
        QPushButton#exitCancel:focus {{ border-color: {accents['focus_ring']}; }}
        QPushButton#exitConfirm {{
            background-color: {colors['accent_fill']}; color: {colors['on_accent']};
            border: 1px solid {accents['confirm_border']}; border-radius: 8px;
            padding: 7px 20px; min-width: 64px; min-height: 22px; font-weight: 600;
        }}
        QPushButton#exitConfirm:hover {{ background-color: {colors['accent_fill_hover']}; border-color: {accents['confirm_border_hover']}; }}
        QPushButton#exitConfirm:pressed {{ background-color: {colors['accent_fill']}; border-color: {accents['confirm_border']}; }}
        QPushButton#exitConfirm:focus {{ border-color: {colors['text_primary']}; }}
        """

    def showEvent(self, event):
        super().showEvent(event)
        self.cancel_button.setFocus(Qt.FocusReason.ActiveWindowFocusReason)

    # 제목 줄이 없으니 카드를 잡아 끌어 옮길 수 있게 한다.
    def mousePressEvent(self, event):
        if event.button() == Qt.MouseButton.LeftButton:
            self._drag_origin = event.globalPosition().toPoint() - self.frameGeometry().topLeft()
            event.accept()
            return
        super().mousePressEvent(event)

    def mouseMoveEvent(self, event):
        if self._drag_origin is not None and event.buttons() & Qt.MouseButton.LeftButton:
            self.move(event.globalPosition().toPoint() - self._drag_origin)
            event.accept()
            return
        super().mouseMoveEvent(event)

    def mouseReleaseEvent(self, event):
        self._drag_origin = None
        super().mouseReleaseEvent(event)


def confirm_app_exit(parent=None, theme=None) -> bool:
    """종료 확인 창을 띄우고 '종료'를 골랐으면 True. 창은 매번 지금 테마로 새로 만든다.

    카드를 못 만들면(색표 손상 등) closeEvent 에서 예외가 새어 창을 아예 못 닫게 되지 않도록
    평범한 QMessageBox(같은 문구 · 기본값 취소)로 물러난다.
    """
    try:
        dialog = ExitConfirmDialog(parent, theme)
    except Exception as exc:   # noqa: BLE001 — 종료 확인은 어떤 경우에도 떠야 한다
        print(f"[Warning] 테마 종료 확인 창을 만들지 못해 기본 창으로 묻습니다: {exc}")
        return _fallback_confirm_exit(parent)
    try:
        return dialog.exec() == QDialog.DialogCode.Accepted
    finally:
        dialog.deleteLater()


def _fallback_confirm_exit(parent=None) -> bool:
    box = QMessageBox(dialog_parent(parent) if parent is not None else None)
    box.setWindowTitle('AI Studio Pro')
    box.setTextFormat(Qt.TextFormat.PlainText)
    box.setText(ExitConfirmDialog.TITLE)
    box.setInformativeText(ExitConfirmDialog.BODY)
    confirm = box.addButton(ExitConfirmDialog.CONFIRM_TEXT, QMessageBox.ButtonRole.AcceptRole)
    cancel = box.addButton(ExitConfirmDialog.CANCEL_TEXT, QMessageBox.ButtonRole.RejectRole)
    box.setDefaultButton(cancel)
    box.setEscapeButton(cancel)
    try:
        box.exec()
        return box.clickedButton() is confirm
    finally:
        box.deleteLater()


class ThemedWebDialogs:
    """QWebEnginePage mixin: standard JS dialogs use the current native theme."""
    def _message_box(self, origin, message, *, confirm=False):
        box = QMessageBox(dialog_parent(self.parent()))
        host = origin.host() or 'AI Studio'
        box.setWindowTitle(f'{host} · ' + ('확인' if confirm else '알림'))
        box.setTextFormat(Qt.TextFormat.PlainText)
        box.setText(str(message))
        box.setStandardButtons(QMessageBox.StandardButton.Ok | QMessageBox.StandardButton.Cancel if confirm else QMessageBox.StandardButton.Ok)
        box.setDefaultButton(QMessageBox.StandardButton.Cancel if confirm else QMessageBox.StandardButton.Ok)
        box.setEscapeButton(QMessageBox.StandardButton.Cancel if confirm else QMessageBox.StandardButton.Ok)
        box.button(QMessageBox.StandardButton.Ok).setText('확인')
        if confirm:
            box.button(QMessageBox.StandardButton.Cancel).setText('취소')
        theme = get_theme_manager()
        box.setStyleSheet(theme.get_stylesheet())
        theme_native_window(box, theme)
        try:
            return box.exec() == QMessageBox.StandardButton.Ok
        finally:
            box.deleteLater()

    def javaScriptAlert(self, security_origin, message):
        self._message_box(security_origin, message)

    def javaScriptConfirm(self, security_origin, message):
        return self._message_box(security_origin, message, confirm=True)

    def javaScriptPrompt(self, security_origin, message, default_value):
        dialog = QInputDialog(dialog_parent(self.parent()))
        dialog.setWindowTitle(f'{security_origin.host() or "AI Studio"} · 입력')
        dialog.setLabelText(str(message))
        for label in dialog.findChildren(QLabel):
            label.setTextFormat(Qt.TextFormat.PlainText)
        dialog.setTextValue(default_value)
        dialog.setOkButtonText('확인')
        dialog.setCancelButtonText('취소')
        theme = get_theme_manager()
        dialog.setStyleSheet(theme.get_stylesheet())
        theme_native_window(dialog, theme)
        try:
            accepted = dialog.exec() == QDialog.DialogCode.Accepted
            return accepted, dialog.textValue() if accepted else ''
        finally:
            dialog.deleteLater()

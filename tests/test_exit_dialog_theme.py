"""종료 확인 창(ui/native_dialogs.ExitConfirmDialog)이 **지금** 테마로 뜨는지 — 사용자 신고
'종료시에 뜨는 창은 테마 적용이 안 된다'의 회귀 가드.

예전 closeEvent 는 영어 Yes/No 회색 버튼의 QMessageBox 였다. 지금은 테마 색표로 그린 카드이고,
설정에서 테마 · 강조색을 바꾸면 save_ui_prefs → _apply_theme_prefs → ThemeManager 로 이어져
다음에 여는 창이 재시작 없이 새 색으로 뜬다. 여기서는 그 경로를 실제 함수(generator_main 의
_apply_theme_prefs · closeEvent 를 AST 로 떼어 낸 것)로 탄다.

Qt 는 프로세스당 QApplication 하나라 test_native_shell 처럼 offscreen 하위 프로세스에서 돈다.
WebEngine 은 만들지 않는다.
"""
import os
import subprocess
import sys
import textwrap
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

_PRELUDE = '''
import ast, sys, types
from pathlib import Path
from unittest.mock import patch
# ui/__init__ 이 앱 전체를 끌어오지 않게 패키지만 세운다.
ui_package = types.ModuleType('ui')
ui_package.__path__ = [str(Path('ui').resolve())]
sys.modules['ui'] = ui_package
from PyQt6.QtWidgets import QApplication, QMainWindow, QWidget, QDialog, QMessageBox, QPushButton
from PyQt6.QtGui import QCloseEvent, QColor
from PyQt6.QtCore import Qt, QTimer
from PyQt6.QtTest import QTest
import utils.theme_manager as theme_module
from core.theme_presets import PRESETS, contrast_ratio
app = QApplication([])
# 실제 싱글톤 경로를 쓰되 사용자 ui_prefs.json 은 읽지 않는다(apply_prefs 가 색을 먼저 정한다).
theme_module._instance = theme_module.ThemeManager()
theme = theme_module.get_theme_manager()
import ui.native_dialogs as nd

def method_from_main(name):
    tree = ast.parse(Path('ui/generator_main.py').read_text(encoding='utf-8'))
    node = next(n for n in ast.walk(tree) if isinstance(n, ast.FunctionDef) and n.name == name)
    scope = {}
    exec(compile(ast.Module(body=[node], type_ignores=[]), name, 'exec'), scope)
    return scope[name]

def visible_exit_dialog():
    return next(w for w in app.topLevelWidgets() if isinstance(w, nd.ExitConfirmDialog) and w.isVisible())

def close_enough(a, b, tol=6):
    a, b = QColor(a), QColor(b)
    return all(abs(x - y) <= tol for x, y in ((a.red(), b.red()), (a.green(), b.green()), (a.blue(), b.blue())))
'''


def run_probe(test: unittest.TestCase, body: str) -> None:
    result = subprocess.run(
        [sys.executable, '-X', 'faulthandler', '-c', textwrap.dedent(_PRELUDE) + textwrap.dedent(body)],
        cwd=ROOT, capture_output=True, text=True, encoding='utf-8', timeout=60,
        env={**os.environ, 'PYTHONIOENCODING': 'utf-8', 'QT_QPA_PLATFORM': 'offscreen', 'QT_OPENGL': 'software'},
    )
    test.assertEqual(result.returncode, 0, result.stdout + result.stderr)


class ExitDialogThemeTests(unittest.TestCase):
    def test_dialog_is_drawn_from_the_live_theme_for_every_preset_and_custom_accent(self):
        run_probe(self, '''
apply_theme_prefs = method_from_main('_apply_theme_prefs')
window = QMainWindow()
window.resize(800, 500)
cases = [{'theme': name} for name in PRESETS]
cases += [
    {'theme': 'cosmos', 'themeOverrides': {'accent': '#ff7a45'}},
    {'theme': 'washi', 'themeOverrides': {'accent': '#2f7d32'}},
    {'theme': 'cosmos'},   # 덮어쓰기를 지우면 프리셋 강조색으로 돌아온다
]
assert len(cases) == 12, len(PRESETS)
seen_fills = []
for prefs in cases:
    apply_theme_prefs(window, prefs)          # 설정에서 테마를 바꿨을 때 브리지가 부르는 그 함수
    colors = theme.get_colors()
    if 'themeOverrides' in prefs:
        assert colors['accent'].lower() == prefs['themeOverrides']['accent'], (prefs, colors['accent'])
    dialog = nd.ExitConfirmDialog(window)     # closeEvent 와 같이 테마 인자 없이 — 싱글톤을 읽어야 한다
    assert dialog.colors == colors, prefs
    assert dialog.parentWidget() is window
    assert dialog.windowModality() == Qt.WindowModality.ApplicationModal
    assert dialog.windowFlags() & Qt.WindowType.FramelessWindowHint
    assert dialog.confirm_button.text() == '종료' and dialog.cancel_button.text() == '취소'
    dialog.show()
    app.processEvents()
    image = dialog.grab().toImage()
    ratio = image.devicePixelRatio()
    def pixel(widget, x, y):
        point = widget.mapTo(dialog, widget.rect().topLeft()) + type(widget.rect().topLeft())(x, y)
        return image.pixelColor(int(point.x() * ratio), int(point.y() * ratio)).name()
    confirm, cancel, card = dialog.confirm_button, dialog.cancel_button, dialog.card
    fill = pixel(confirm, 6, confirm.height() // 2)
    assert close_enough(fill, colors['accent_fill']), (prefs, fill, colors['accent_fill'])
    cancel_fill = pixel(cancel, 6, cancel.height() // 2)
    assert close_enough(cancel_fill, colors['bg_button']), (prefs, cancel_fill, colors['bg_button'])
    card_fill = pixel(card, 30, card.height() - 6)
    assert close_enough(card_fill, colors['bg_card']), (prefs, card_fill, colors['bg_card'])
    title = dialog.title_label.palette().color(dialog.title_label.foregroundRole()).name()
    assert title == colors['text_primary'].lower(), (prefs, title)
    assert contrast_ratio(colors['on_accent'], colors['accent_fill']) >= 4.5, prefs
    assert contrast_ratio(colors['text_primary'], colors['bg_card']) >= 4.5, prefs
    seen_fills.append(fill)
    dialog.close()
    dialog.deleteLater()
    app.processEvents()
assert seen_fills[-1] == seen_fills[list(PRESETS).index('cosmos')], seen_fills
assert len(set(seen_fills)) >= 8, seen_fills
''')

    def test_low_contrast_custom_accent_keeps_glyph_and_confirm_outline_visible(self):
        # 리뷰 지적: 카드 밝기와 가까운 강조색(다크 카드에 #111111, 흰 카드에 #FFE600)이면 전원 기호가
        # 사라지고 '종료' 버튼이 카드에 묻혔다. 설정 색 입력은 낮은 대비를 막지 않는다(경고만).
        run_probe(self, '''
apply_theme_prefs = method_from_main('_apply_theme_prefs')
window = QMainWindow()
window.resize(800, 500)
# 프리셋 강조색은 카드 위에서 충분히 보여 손대지 않는다 — 디자인이 그대로여야 한다.
for name in PRESETS:
    apply_theme_prefs(window, {'theme': name})
    colors = theme.get_colors()
    accents = nd.exit_card_accents(colors)
    assert accents['glyph'] == colors['accent'] == accents['focus_ring'], (name, accents)
    assert accents['confirm_border'] == colors['accent_fill'], (name, accents)
    assert accents['confirm_border_hover'] == colors['accent_fill_hover'], (name, accents)
for prefs in ({'theme': 'cosmos', 'themeOverrides': {'accent': '#111111'}},
              {'theme': 'glacier', 'themeOverrides': {'accent': '#FFE600'}},
              {'theme': 'washi', 'themeOverrides': {'accent': '#FFFFFF'}}):
    apply_theme_prefs(window, prefs)
    colors = theme.get_colors()
    assert contrast_ratio(colors['accent_fill'], colors['bg_card']) < 3, prefs   # 정말 낮은 대비 사례
    dialog = nd.ExitConfirmDialog(window)
    accents = dialog.accents
    assert contrast_ratio(accents['glyph'], accents['disc']) >= 3, (prefs, accents)
    assert contrast_ratio(accents['confirm_border'], colors['bg_card']) >= 3, (prefs, accents)
    assert contrast_ratio(accents['focus_ring'], colors['bg_card']) >= 3, (prefs, accents)
    assert contrast_ratio(accents['confirm_border_hover'], colors['bg_card']) >= 3, (prefs, accents)
    dialog.show()
    app.processEvents()
    image = dialog.grab().toImage()
    ratio = image.devicePixelRatio()
    def pixel(widget, x, y):
        point = widget.mapTo(dialog, widget.rect().topLeft()) + type(widget.rect().topLeft())(x, y)
        return image.pixelColor(int(point.x() * ratio), int(point.y() * ratio)).name()
    confirm = dialog.confirm_button
    # 채움은 사용자 색 그대로(글자 대비는 accent_fill 이 맞춘다), 윤곽만 카드와 갈린다.
    fill = pixel(confirm, 8, confirm.height() // 2)
    assert close_enough(fill, colors['accent_fill']), (prefs, fill)
    edge = pixel(confirm, 0, confirm.height() // 2)
    assert contrast_ratio(edge, colors['bg_card']) >= 2.5, (prefs, edge, colors['bg_card'])
    # 전원 기호의 세로 막대(가운데 x=20, y=10~19)가 원판과 구별된다.
    stroke = pixel(dialog.glyph, 20, 14)
    assert contrast_ratio(stroke, accents['disc']) >= 2.5, (prefs, stroke, accents['disc'])
    dialog.close()
    dialog.deleteLater()
    app.processEvents()
''')

    def test_buttons_enter_and_escape(self):
        run_probe(self, '''
theme.apply_prefs({'theme': 'cosmos'})
window = QMainWindow()
results = []
def run(action):
    def act():
        dialog = visible_exit_dialog()
        try:
            assert dialog.cancel_button.isDefault(), '기본 버튼은 예전 QMessageBox 처럼 취소'
            assert not dialog.confirm_button.isDefault()
            action(dialog)
        except Exception as exc:
            results.append(repr(exc))
            dialog.reject()
    QTimer.singleShot(0, act)
    return nd.confirm_app_exit(window)
assert run(lambda d: d.confirm_button.click()) is True
assert run(lambda d: d.cancel_button.click()) is False
# Enter/Return 를 다이얼로그에 → 기본 버튼(취소)
assert run(lambda d: QTest.keyClick(d, Qt.Key.Key_Return)) is False
assert run(lambda d: QTest.keyClick(d, Qt.Key.Key_Enter)) is False
assert run(lambda d: QTest.keyClick(d, Qt.Key.Key_Escape)) is False
assert run(lambda d: d.close()) is False          # Alt+F4 · 창 닫기
# 포커스 받은 버튼이 Enter 를 받는다 — '취소'에서 Enter 가 '종료'로 새면 안 된다(autoDefault 회귀).
assert run(lambda d: QTest.keyClick(d.cancel_button, Qt.Key.Key_Return)) is False
assert run(lambda d: QTest.keyClick(d.confirm_button, Qt.Key.Key_Return)) is True
assert run(lambda d: QTest.keyClick(d.confirm_button, Qt.Key.Key_Space)) is True
assert not results, results
# 창은 매번 새로 만들고 지운다 — 남아 있는 확인 창이 없어야 한다.
app.processEvents()
QApplication.sendPostedEvents(None, 0)
assert not [w for w in app.topLevelWidgets() if isinstance(w, nd.ExitConfirmDialog)]
''')

    def test_close_event_quits_only_on_confirm_and_guards_reentry(self):
        run_probe(self, '''
close_event = method_from_main('closeEvent')
window = QMainWindow()
quit_calls = []
window._quit_app = lambda: quit_calls.append(True)
answers, calls = [], []
def fake_confirm(parent=None, theme=None):
    calls.append(parent)
    return answers.pop(0)
with patch.object(nd, 'confirm_app_exit', fake_confirm):
    answers[:] = [False]
    event = QCloseEvent(); close_event(window, event)
    assert not event.isAccepted() and quit_calls == [] and calls == [window]
    answers[:] = [True]
    event = QCloseEvent(); close_event(window, event)
    assert quit_calls == [True]
    # 확인 창이 떠 있는 동안 또 닫기 요청(트레이 · 콘솔 Ctrl+C → app.quit) → 창을 하나 더 띄우지 않고 무시
    nested = []
    def confirm_with_second_close(parent=None, theme=None):
        calls.append(parent)
        inner = QCloseEvent(); close_event(window, inner)
        nested.append(inner.isAccepted())
        return False
    with patch.object(nd, 'confirm_app_exit', confirm_with_second_close):
        event = QCloseEvent(); close_event(window, event)
    assert nested == [False] and not event.isAccepted() and len(calls) == 3, (nested, calls)
    assert getattr(window, '_exit_confirm_open', False) is False
    # 확인 창이 예외로 죽어도 가드가 풀려야 다음 닫기가 다시 묻는다
    def broken(parent=None, theme=None):
        raise RuntimeError('boom')
    with patch.object(nd, 'confirm_app_exit', broken):
        try:
            close_event(window, QCloseEvent())
        except RuntimeError:
            pass
    assert window._exit_confirm_open is False
assert quit_calls == [True]

# 끝까지(가짜 없이): 실제 카드가 뜨고 '종료'를 눌러야만 _quit_app
for press, expect_quit in (('confirm', True), ('cancel', False), ('escape', False)):
    before = len(quit_calls)
    def press_button(press=press):
        dialog = visible_exit_dialog()
        if press == 'confirm':
            dialog.confirm_button.click()
        elif press == 'cancel':
            dialog.cancel_button.click()
        else:
            QTest.keyClick(dialog, Qt.Key.Key_Escape)
    QTimer.singleShot(0, press_button)
    event = QCloseEvent()
    close_event(window, event)
    assert event.isAccepted() == expect_quit, press
    assert len(quit_calls) - before == int(expect_quit), press
''')

    def test_fallback_box_still_asks_when_the_card_cannot_be_built(self):
        run_probe(self, '''
window = QMainWindow()
def broken(*args, **kwargs):
    raise KeyError('bg_card')
seen = []
def answer(choice):
    box = next(w for w in app.topLevelWidgets() if isinstance(w, QMessageBox) and w.isVisible())
    texts = sorted(b.text() for b in box.buttons())
    seen.append((texts, box.defaultButton().text()))
    target = next(b for b in box.buttons() if b.text() == choice) if choice else None
    if target is None:
        QTest.keyClick(box, Qt.Key.Key_Escape)
    else:
        target.click()
with patch.object(nd.ExitConfirmDialog, '__init__', broken):
    QTimer.singleShot(0, lambda: answer('종료'))
    assert nd.confirm_app_exit(window) is True
    QTimer.singleShot(0, lambda: answer(None))
    assert nd.confirm_app_exit(window) is False
assert seen == [(['종료', '취소'], '취소')] * 2, seen
''')

    def test_titlebar_helper_is_a_safe_noop_offscreen_and_paints_the_theme_on_windows(self):
        run_probe(self, '''
import ctypes
theme.apply_prefs({'theme': 'cosmos'})
assert nd._colorref('#123456') == 0x563412
assert nd._colorref('#abc') == 0xCCBBAA
plain = QWidget()
# offscreen: 아무것도 안 하고, 네이티브 창을 억지로 만들지도 않는다
assert nd.apply_window_titlebar_theme(plain) is False
assert plain.windowHandle() is None
assert nd.theme_native_window(plain) is plain
themer = plain._aistudio_titlebar_themer
assert nd.theme_native_window(plain) is plain and plain._aistudio_titlebar_themer is themer   # 필터는 하나
assert plain.windowHandle() is None
assert nd.theme_native_window('not a widget') == 'not a widget'
plain.show(); app.processEvents(); plain.close()

# Windows 경로의 논리(가짜 DWM 함수): 다크/라이트 모드 값과 제목 줄 색
calls = []
def fake_setter(hwnd, attribute, value_ref, size):
    calls.append((attribute, ctypes.cast(value_ref, ctypes.POINTER(ctypes.c_uint)).contents.value))
    return 0
window = QMainWindow(); window.show(); app.processEvents()
with patch.object(nd, '_dwm_setter', lambda: fake_setter), \\
        patch.object(nd.QGuiApplication, 'platformName', staticmethod(lambda: 'windows')):
    for name in ('cosmos', 'washi', 'glacier', 'default'):
        theme.apply_prefs({'theme': name})
        calls.clear()
        assert nd.apply_window_titlebar_theme(window) is True
        colors = theme.get_colors()
        got = dict(calls)
        assert got[nd._DWMWA_USE_IMMERSIVE_DARK_MODE] == (0 if colors['mode'] == 'light' else 1), (name, got)
        assert got[nd._DWMWA_CAPTION_COLOR] == nd._colorref(colors['bg_primary']), name
        assert got[nd._DWMWA_TEXT_COLOR] == nd._colorref(colors['text_primary']), name
    # 설정에서 테마를 바꾸면 apply_native_shell_theme 가 메인 창 제목 줄도 다시 칠한다
    calls.clear()
    theme.apply_prefs({'theme': 'botanical'})
    nd.apply_native_shell_theme(window, theme)
    assert dict(calls)[nd._DWMWA_CAPTION_COLOR] == nd._colorref(theme.get_colors()['bg_primary'])
    # 제목 줄 없는 창(종료 카드)은 건드리지 않는다
    calls.clear()
    dialog = nd.ExitConfirmDialog(window); dialog.show(); app.processEvents()
    assert nd.apply_window_titlebar_theme(dialog) is False and calls == []
    dialog.close()
window.close()
''')


class DialogStylesheetTests(unittest.TestCase):
    """전역 QSS 의 다이얼로그 규칙 — Qt 없이 문자열만 본다."""

    def test_dialog_rules_follow_the_theme_and_stay_scoped_to_dialogs(self):
        from utils.theme_manager import ThemeManager

        manager = ThemeManager()
        for prefs in ({'theme': 'cosmos'}, {'theme': 'washi', 'themeOverrides': {'accent': '#2f7d32'}}):
            colors = manager.apply_prefs(prefs)
            qss = manager.get_stylesheet()
            compact = ' '.join(qss.split())
            self.assertIn(f"QDialog {{ background-color: {colors['bg_secondary']}; }}", compact)
            self.assertIn(
                f"QDialog QPushButton:default {{ background-color: {colors['accent_fill']}; "
                f"color: {colors['on_accent']};", compact)
            self.assertIn(f"QDialog QPushButton:focus {{ border: 1px solid {colors['accent']}; }}", compact)
            self.assertIn(f"QDialog QPushButton:default:disabled {{ background-color: {colors['disabled_bg']};",
                          compact)
            # :default 가 맨 QPushButton:pressed 보다 구체적이라 기본 버튼의 누름 상태를 따로 둔다 —
            # :hover 뒤(같은 구체성이면 뒤가 이긴다), :disabled 앞.
            pressed = f"QDialog QPushButton:default:pressed {{ background-color: {colors['accent_fill']};"
            self.assertIn(pressed, compact)
            self.assertLess(compact.index('QDialog QPushButton:default:hover'), compact.index(pressed))
            self.assertLess(compact.index(pressed), compact.index('QDialog QPushButton:default:disabled'))
            self.assertIn(f"QMessageBox QLabel#qt_msgbox_label {{ color: {colors['text_primary']};", compact)
            # 이 QSS 는 메인 창 · 브라우저/백엔드 탭에도 걸린다 — 포커스/기본 버튼 규칙이 맨 QPushButton 에
            # 붙으면 그 탭들의 버튼이 클릭 뒤 강조 테두리로 남는다.
            for line in qss.splitlines():
                stripped = line.strip()
                self.assertFalse(stripped.startswith(('QPushButton:focus', 'QPushButton:default')), stripped)


if __name__ == '__main__':
    unittest.main()

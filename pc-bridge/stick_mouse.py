import ipaddress
import json
import platform
import queue
import threading
import time
import tkinter as tk
import urllib.error
import urllib.parse
import urllib.request
from tkinter import ttk
from typing import Any

APP_TITLE = "CHEATLAB StickMouse"
POLL_INTERVAL = 0.035
MAX_RESPONSE_BYTES = 4096

MOUSEEVENTF_MOVE = 0x0001
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004
MOUSEEVENTF_RIGHTDOWN = 0x0008
MOUSEEVENTF_RIGHTUP = 0x0010


def validate_host(value: str) -> str:
    value = value.strip()
    if value.startswith("http://"):
        value = value[7:]
    if "/" in value or ":" in value or "@" in value:
        raise ValueError("Укажи только локальный IP, например 192.168.1.120")
    try:
        address = ipaddress.ip_address(value)
    except ValueError as exc:
        raise ValueError("Нужен IPv4-адрес стика в локальной сети.") from exc
    if address.version != 4 or not (address.is_private or address.is_link_local):
        raise ValueError("Разрешены только локальные IPv4-адреса.")
    return str(address)


class StickClient:
    def __init__(self, host: str):
        self.base = "http://" + validate_host(host)

    def request(self, path: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
        data = None
        headers = {"Accept": "application/json", "Cache-Control": "no-store"}
        method = "GET"
        if payload is not None:
            data = urllib.parse.urlencode(payload).encode("utf-8")
            headers["Content-Type"] = "application/x-www-form-urlencoded"
            method = "POST"
        req = urllib.request.Request(self.base + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=1.5) as response:
                raw = response.read(MAX_RESPONSE_BYTES + 1)
                if len(raw) > MAX_RESPONSE_BYTES:
                    raise RuntimeError("Слишком большой ответ устройства.")
                return json.loads(raw.decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = exc.read(1000).decode("utf-8", "replace")
            try:
                detail = json.loads(detail).get("error", detail)
            except Exception:
                pass
            raise RuntimeError(f"HTTP {exc.code}: {detail}") from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise RuntimeError("Нет связи со стиком: " + str(exc)) from exc

    def enable(self) -> dict[str, Any]:
        return self.request("/api/mouse/enable", {"enabled": "1"})

    def disable(self) -> None:
        try:
            self.request("/api/mouse/enable", {"enabled": "0"})
        except Exception:
            pass

    def state(self) -> dict[str, Any]:
        return self.request("/api/mouse/state")


class StickMouseApp:
    def __init__(self, root: tk.Tk):
        self.root = root
        self.root.title(APP_TITLE)
        self.root.geometry("460x390")
        self.root.minsize(420, 350)
        self.root.configure(bg="#0b0c0e")

        self.events: queue.Queue[tuple[str, str]] = queue.Queue()
        self.stop_event = threading.Event()
        self.worker: threading.Thread | None = None
        self.client: StickClient | None = None
        self.connected = False

        self.host_var = tk.StringVar(value="192.168.4.1")
        self.gain_var = tk.DoubleVar(value=18.0)
        self.status_var = tk.StringVar(value="Отключено")
        self.host_info_var = tk.StringVar(value="Укажи IP стика в той же Wi-Fi сети.")
        self.gain_value = 18.0
        self._build()
        self.root.after(120, self._drain_events)
        self.root.protocol("WM_DELETE_WINDOW", self.close)

    def _build(self) -> None:
        style = ttk.Style()
        try:
            style.theme_use("clam")
        except tk.TclError:
            pass
        style.configure("TFrame", background="#0b0c0e")
        style.configure("TLabel", background="#0b0c0e", foreground="#f2f3f5", font=("Segoe UI", 10))
        style.configure("Title.TLabel", font=("Segoe UI Semibold", 18))
        style.configure("Muted.TLabel", foreground="#9ca2aa")
        style.configure("TButton", padding=9, font=("Segoe UI Semibold", 9))
        style.configure("Horizontal.TScale", background="#0b0c0e")

        outer = ttk.Frame(self.root, padding=20)
        outer.pack(fill="both", expand=True)
        ttk.Label(outer, text="CHEATLAB / M5STICKS3", style="Muted.TLabel").pack(anchor="w")
        ttk.Label(outer, text="Air Mouse", style="Title.TLabel").pack(anchor="w", pady=(3, 10))
        ttk.Label(outer, text="IP-АДРЕС СТИКА").pack(anchor="w")
        entry = ttk.Entry(outer, textvariable=self.host_var, font=("Consolas", 11))
        entry.pack(fill="x", pady=(4, 10), ipady=5)

        ttk.Label(outer, text="ЧУВСТВИТЕЛЬНОСТЬ").pack(anchor="w")
        slider_row = ttk.Frame(outer)
        slider_row.pack(fill="x", pady=(3, 10))
        ttk.Scale(slider_row, from_=4, to=60, variable=self.gain_var, orient="horizontal").pack(
            side="left", fill="x", expand=True
        )
        self.gain_label = ttk.Label(slider_row, text="18", width=4)
        self.gain_label.pack(side="right")
        self.gain_var.trace_add("write", self._gain_changed)

        self.connect_button = ttk.Button(outer, text="ПОДКЛЮЧИТЬ МЫШЬ", command=self.connect)
        self.connect_button.pack(fill="x", pady=(4, 8))
        self.stop_button = ttk.Button(outer, text="ОСТАНОВИТЬ", command=self.stop, state="disabled")
        self.stop_button.pack(fill="x")

        ttk.Separator(outer).pack(fill="x", pady=14)
        status = ttk.Frame(outer)
        status.pack(fill="x")
        ttk.Label(status, text="СОСТОЯНИЕ", style="Muted.TLabel").pack(side="left")
        ttk.Label(status, textvariable=self.status_var).pack(side="right")
        ttk.Label(outer, textvariable=self.host_info_var, style="Muted.TLabel", wraplength=410).pack(
            anchor="w", pady=(9, 8)
        )
        ttk.Label(
            outer,
            text="A (синяя передняя кнопка) — ЛКМ\nB — ПКМ\nПоворачивай корпус стика для перемещения курсора.",
            style="Muted.TLabel",
            justify="left",
        ).pack(anchor="w", pady=(0, 7))
        ttk.Label(
            outer,
            text="Оба устройства должны быть в одной сети. Для первого подключения можно использовать 192.168.4.1, если ПК подключён к точке доступа стика.",
            style="Muted.TLabel",
            wraplength=410,
        ).pack(anchor="w")

    def _gain_changed(self, *_: object) -> None:
        self.gain_value = float(self.gain_var.get())
        self.gain_label.configure(text=str(int(self.gain_value)))

    def connect(self) -> None:
        if self.worker and self.worker.is_alive():
            return
        if platform.system() != "Windows":
            self.status_var.set("Нужна Windows")
            return
        try:
            host = validate_host(self.host_var.get())
            self.client = StickClient(host)
        except ValueError as exc:
            self.status_var.set(str(exc))
            return

        self.stop_event.clear()
        self.connect_button.configure(state="disabled")
        self.stop_button.configure(state="normal")
        self.status_var.set("Проверяю устройство…")
        self.worker = threading.Thread(target=self._run, daemon=True)
        self.worker.start()

    @staticmethod
    def _move_cursor(dx: int, dy: int) -> None:
        import ctypes

        if dx or dy:
            # Win32 mouse_event expects unsigned DWORD parameters; two's-complement
            # preserves negative relative movement.
            ctypes.windll.user32.mouse_event(
                MOUSEEVENTF_MOVE,
                ctypes.c_uint32(dx).value,
                ctypes.c_uint32(dy).value,
                0,
                0,
            )

    @staticmethod
    def _click(left: bool) -> None:
        import ctypes

        down = MOUSEEVENTF_LEFTDOWN if left else MOUSEEVENTF_RIGHTDOWN
        up = MOUSEEVENTF_LEFTUP if left else MOUSEEVENTF_RIGHTUP
        ctypes.windll.user32.mouse_event(down, 0, 0, 0, 0)
        time.sleep(0.018)
        ctypes.windll.user32.mouse_event(up, 0, 0, 0, 0)

    def _run(self) -> None:
        assert self.client is not None
        try:
            initial = self.client.state()
            if not initial.get("ip"):
                raise RuntimeError("Устройство не распознано как CHEATLAB Air Mouse.")
            self.client.enable()
            state = self.client.state()
            last_x = float(state.get("x", 0.0))
            last_y = float(state.get("y", 0.0))
            last_left = int(state.get("left", 0))
            last_right = int(state.get("right", 0))
            self.events.put(("status", "Подключено · " + str(initial.get("ip", ""))))
            self.events.put(("info", "Держи стик удобно; чувствительность можно менять ползунком."))

            while not self.stop_event.is_set():
                started = time.monotonic()
                state = self.client.state()
                x = float(state.get("x", last_x))
                y = float(state.get("y", last_y))
                left = int(state.get("left", last_left))
                right = int(state.get("right", last_right))

                gain = max(4.0, min(60.0, self.gain_value))
                dx = int((x - last_x) * gain)
                dy = int((y - last_y) * gain)
                self._move_cursor(dx, dy)

                left_delta = (left - last_left) & 0xFFFFFFFF
                right_delta = (right - last_right) & 0xFFFFFFFF
                for _ in range(min(left_delta, 4)):
                    self._click(True)
                for _ in range(min(right_delta, 4)):
                    self._click(False)

                last_x, last_y = x, y
                last_left, last_right = left, right
                delay = POLL_INTERVAL - (time.monotonic() - started)
                if delay > 0:
                    self.stop_event.wait(delay)
        except Exception as exc:
            self.events.put(("error", str(exc)))
        finally:
            if self.client:
                self.client.disable()
            self.events.put(("stopped", "Отключено"))

    def stop(self) -> None:
        self.stop_event.set()
        self.status_var.set("Отключаю…")

    def _drain_events(self) -> None:
        try:
            while True:
                kind, value = self.events.get_nowait()
                if kind == "status":
                    self.status_var.set(value)
                elif kind == "info":
                    self.host_info_var.set(value)
                elif kind == "error":
                    self.status_var.set("Ошибка")
                    self.host_info_var.set(value[:300])
                elif kind == "stopped":
                    self.status_var.set(value)
                    self.connect_button.configure(state="normal")
                    self.stop_button.configure(state="disabled")
        except queue.Empty:
            pass
        self.root.after(120, self._drain_events)

    def close(self) -> None:
        self.stop_event.set()
        self.root.after(180, self.root.destroy)


def main() -> None:
    root = tk.Tk()
    StickMouseApp(root)
    root.mainloop()


if __name__ == "__main__":
    main()

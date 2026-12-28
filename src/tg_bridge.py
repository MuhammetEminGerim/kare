#!/usr/bin/env python3
"""Kare Telegram MTProto bridge (kurigram + tgcrypto) over stdin/stdout JSON-Lines."""

import asyncio
import json
import os
import sys
import time
import zipfile
from pathlib import Path
from typing import Dict, Optional

if hasattr(sys.stdin, "reconfigure"):
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

# Ensure Kurigram/Pyrogram has an event loop on Python 3.12+
try:
    asyncio.get_event_loop()
except RuntimeError:
    asyncio.set_event_loop(asyncio.new_event_loop())

try:
    from pyrogram import Client
    from pyrogram.errors import (
        FloodWait,
        PasswordHashInvalid,
        PhoneCodeExpired,
        PhoneCodeInvalid,
        SessionPasswordNeeded,
    )
except Exception as import_err:
    Client = None  # type: ignore
    IMPORT_ERROR = str(import_err)
else:
    IMPORT_ERROR = ""


def emit(obj: dict) -> None:
    try:
        sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
        sys.stdout.flush()
    except Exception:
        pass


class Bridge:
    def __init__(self, data_dir: str) -> None:
        self.data_dir = Path(data_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.session_name = str(self.data_dir / "kare_tg")
        self.client: Optional[Client] = None
        self.api_id: int = 0
        self.api_hash: str = ""
        self.pending_phone: str = ""
        self.pending_code_hash: str = ""
        self.download_tasks: Dict[str, asyncio.Task] = {}
        self.thumb_sem = asyncio.Semaphore(2)
        self._connect_lock = asyncio.Lock()

    async def _ensure_client(self, api_id: int = 0, api_hash: str = "") -> Client:
        if Client is None:
            raise RuntimeError(
                "kurigram kurulu değil. Kurmak için: python -m pip install kurigram tgcrypto"
                + (f" ({IMPORT_ERROR})" if IMPORT_ERROR else "")
            )
        if api_id:
            self.api_id = int(api_id)
        if api_hash:
            self.api_hash = str(api_hash).strip()

        async with self._connect_lock:
            if self.client is not None:
                if not self.client.is_connected:
                    await self.client.connect()
                return self.client

            if not self.api_id or not self.api_hash:
                raise RuntimeError("API_ID ve API_HASH ayarlanmamış.")

            self.client = Client(
                name=self.session_name,
                api_id=self.api_id,
                api_hash=self.api_hash,
                workdir=str(self.data_dir),
                max_concurrent_transmissions=6,
                no_updates=True,
                sleep_threshold=30,
            )
            await self.client.connect()
            return self.client

    async def _get_me_safe(self) -> Optional[dict]:
        if self.client is None or not self.client.is_connected:
            return None
        try:
            me = await self.client.get_me()
            if not me:
                return None
            return {
                "id": me.id,
                "first_name": me.first_name or "",
                "last_name": me.last_name or "",
                "username": me.username or "",
                "phone": me.phone_number or "",
            }
        except Exception:
            return None

    async def handle_status(self, req: dict) -> dict:
        if Client is None:
            return {
                "ok": False,
                "installed": False,
                "logged_in": False,
                "error": "kurigram kurulu değil: python -m pip install kurigram tgcrypto",
            }
        api_id = int(req.get("api_id") or self.api_id or 0)
        api_hash = str(req.get("api_hash") or self.api_hash or "").strip()
        session_file = Path(self.session_name + ".session")
        if not api_id or not api_hash:
            return {
                "ok": True,
                "installed": True,
                "configured": False,
                "logged_in": False,
                "has_session": session_file.exists(),
            }
        if not session_file.exists() and self.client is None:
            self.api_id = api_id
            self.api_hash = api_hash
            return {
                "ok": True,
                "installed": True,
                "configured": True,
                "logged_in": False,
                "has_session": False,
            }
        try:
            await self._ensure_client(api_id, api_hash)
            me = await self._get_me_safe()
            return {
                "ok": True,
                "installed": True,
                "configured": True,
                "logged_in": me is not None,
                "user": me,
            }
        except Exception as exc:
            return {
                "ok": True,
                "installed": True,
                "configured": True,
                "logged_in": False,
                "error": str(exc),
            }

    async def handle_auth_send_code(self, req: dict) -> dict:
        api_id = int(req.get("api_id") or 0)
        api_hash = str(req.get("api_hash") or "").strip()
        phone = str(req.get("phone") or "").strip()
        if not api_id or not api_hash or not phone:
            return {"ok": False, "error": "API_ID, API_HASH ve telefon numarası zorunludur."}

        # Recreate client if credentials changed
        if self.client is not None and (self.api_id != api_id or self.api_hash != api_hash):
            try:
                await self.client.disconnect()
            except Exception:
                pass
            self.client = None

        client = await self._ensure_client(api_id, api_hash)
        sent = await client.send_code(phone)
        self.pending_phone = phone
        self.pending_code_hash = sent.phone_code_hash
        return {"ok": True, "sent": True}

    async def handle_auth_sign_in(self, req: dict) -> dict:
        phone = str(req.get("phone") or self.pending_phone or "").strip()
        code = str(req.get("code") or "").strip().replace(" ", "").replace("-", "")
        if not phone or not code or not self.pending_code_hash:
            return {"ok": False, "error": "Önce doğrulama kodu gönderin."}
        client = await self._ensure_client()
        try:
            await client.sign_in(phone, self.pending_code_hash, code)
            me = await self._get_me_safe()
            return {"ok": True, "logged_in": True, "user": me}
        except SessionPasswordNeeded:
            return {"ok": False, "need_2fa": True, "error": "İki adımlı doğrulama (2FA) şifresi gerekli."}
        except PhoneCodeInvalid:
            return {"ok": False, "error": "Doğrulama kodu geçersiz."}
        except PhoneCodeExpired:
            return {"ok": False, "error": "Doğrulama kodunun süresi doldu. Yeni kod isteyin."}

    async def handle_auth_2fa(self, req: dict) -> dict:
        password = str(req.get("password") or "")
        if not password:
            return {"ok": False, "error": "2FA şifresi boş olamaz."}
        client = await self._ensure_client()
        try:
            await client.check_password(password)
            me = await self._get_me_safe()
            return {"ok": True, "logged_in": True, "user": me}
        except PasswordHashInvalid:
            return {"ok": False, "error": "2FA şifresi hatalı."}

    async def handle_logout(self, _req: dict) -> dict:
        if self.client is not None:
            try:
                if self.client.is_connected:
                    await self.client.log_out()
            except Exception:
                try:
                    await self.client.disconnect()
                except Exception:
                    pass
            self.client = None
        return {"ok": True, "logged_in": False}

    async def _find_tagged_doc(self, client: Client, chat_id: int, tag: str, topic_id: int):
        best = None
        try:
            async for msg in client.search_messages(chat_id, query=tag, limit=15):
                if not getattr(msg, "document", None):
                    continue
                msg_topic = getattr(msg, "message_thread_id", None)
                if topic_id and msg_topic not in (None, topic_id):
                    continue
                if best is None or msg.id > best.id:
                    best = msg
        except Exception:
            pass
        return best

    async def handle_sync_catalog(self, req: dict) -> dict:
        chat_id = int(req.get("chat_id") or 0)
        topic_id = int(req.get("topic_id") or 1)
        covers_last_msg_id = int(req.get("covers_last_msg_id") or 0)
        catalog_dest = Path(str(req.get("catalog_dest") or (self.data_dir / "catalog.json")))
        covers_dir = Path(str(req.get("covers_dir") or (self.data_dir / "covers")))

        if not chat_id:
            return {"ok": False, "error": "Telegram grup kimliği (chat_id) belirtilmedi."}

        client = await self._ensure_client(
            int(req.get("api_id") or self.api_id or 0),
            str(req.get("api_hash") or self.api_hash or ""),
        )
        me = await self._get_me_safe()
        if me is None:
            return {"ok": False, "need_auth": True, "error": "Telegram oturumu açık değil."}

        emit({"type": "event", "event": "sync_progress", "stage": "search", "message": "Telegram katalog mesajı aranıyor…"})
        cat_msg = await self._find_tagged_doc(client, chat_id, "#KARE_CATALOG", topic_id)
        if cat_msg is None:
            return {
                "ok": False,
                "error": "Grupta #KARE_CATALOG etiketli catalog.json belgesi bulunamadı.",
            }

        catalog_dest.parent.mkdir(parents=True, exist_ok=True)
        part_cat = catalog_dest.with_suffix(".json.part")
        last_emit = [0.0]

        def cat_prog(current: int, total: int) -> None:
            now = time.monotonic()
            if now - last_emit[0] < 0.2 and current < total:
                return
            last_emit[0] = now
            emit({
                "type": "event",
                "event": "sync_progress",
                "stage": "catalog",
                "current": current,
                "total": total,
                "message": "Katalog indiriliyor…",
            })

        await client.download_media(cat_msg, file_name=str(part_cat), progress=cat_prog)
        if not part_cat.exists() or part_cat.stat().st_size == 0:
            return {"ok": False, "error": "catalog.json indirilemedi."}
        os.replace(str(part_cat), str(catalog_dest))

        covers_synced = False
        covers_missing = False
        covers_msg_id = covers_last_msg_id
        covers_count = 0

        emit({"type": "event", "event": "sync_progress", "stage": "search_covers", "message": "Kapak paketi (#KARE_COVERS) kontrol ediliyor…"})
        cov_msg = await self._find_tagged_doc(client, chat_id, "#KARE_COVERS", topic_id)
        if cov_msg is None:
            covers_missing = True
        elif cov_msg.id != covers_last_msg_id:
            covers_dir.mkdir(parents=True, exist_ok=True)
            zip_part = self.data_dir / "covers.zip.part"
            last_emit[0] = 0.0

            def cov_prog(current: int, total: int) -> None:
                now = time.monotonic()
                if now - last_emit[0] < 0.25 and current < total:
                    return
                last_emit[0] = now
                emit({
                    "type": "event",
                    "event": "sync_progress",
                    "stage": "covers",
                    "current": current,
                    "total": total,
                    "message": "Kapaklar indiriliyor…",
                })

            await client.download_media(cov_msg, file_name=str(zip_part), progress=cov_prog)
            if zip_part.exists() and zip_part.stat().st_size > 0:
                emit({"type": "event", "event": "sync_progress", "stage": "extract_covers", "message": "Kapaklar açılıyor…"})
                covers_count = self._extract_covers_zip(zip_part, covers_dir)
                try:
                    zip_part.unlink()
                except Exception:
                    pass
                covers_synced = True
                covers_msg_id = cov_msg.id

        return {
            "ok": True,
            "catalog_msg_id": cat_msg.id,
            "covers_synced": covers_synced,
            "covers_missing": covers_missing,
            "covers_msg_id": covers_msg_id,
            "covers_count": covers_count,
        }

    def _extract_covers_zip(self, zip_path: Path, covers_dir: Path) -> int:
        extracted = 0
        allowed_exts = {".webp", ".jpg", ".jpeg", ".png"}
        with zipfile.ZipFile(str(zip_path), "r") as zf:
            for info in zf.infolist():
                if info.is_dir():
                    continue
                name = os.path.basename(info.filename.replace("\\", "/"))
                if not name or name.startswith("."):
                    continue
                ext = os.path.splitext(name)[1].lower()
                if ext not in allowed_exts:
                    continue
                target = covers_dir / name
                with zf.open(info, "r") as src, open(str(target), "wb") as dst:
                    while True:
                        chunk = src.read(65536)
                        if not chunk:
                            break
                        dst.write(chunk)
                extracted += 1
        return extracted

    async def handle_download(self, req: dict) -> dict:
        item_id = str(req.get("item_id") or "").strip()
        chat_id = int(req.get("chat_id") or 0)
        message_id = int(req.get("message_id") or 0)
        dest_path = Path(str(req.get("dest_path") or ""))
        prefetch = bool(req.get("prefetch", False))

        if not item_id or not chat_id or not message_id or not str(dest_path):
            return {"ok": False, "error": "Eksik indirme parametresi."}

        if dest_path.exists() and dest_path.stat().st_size > 0:
            return {"ok": True, "item_id": item_id, "path": str(dest_path), "cached": True}

        client = await self._ensure_client(
            int(req.get("api_id") or self.api_id or 0),
            str(req.get("api_hash") or self.api_hash or ""),
        )
        me = await self._get_me_safe()
        if me is None:
            return {"ok": False, "need_auth": True, "error": "Telegram oturumu açık değil."}

        dest_path.parent.mkdir(parents=True, exist_ok=True)
        part_path = Path(str(dest_path) + ".part")

        async def _run_dl() -> dict:
            try:
                msg = await client.get_messages(chat_id, message_id)
                if not msg or not getattr(msg, "document", None):
                    return {"ok": False, "item_id": item_id, "error": "Telegram mesajında dosya bulunamadı."}

                start_t = time.monotonic()
                last_t = [start_t]

                def prog(current: int, total: int) -> None:
                    now = time.monotonic()
                    if now - last_t[0] < 0.18 and current < total:
                        return
                    last_t[0] = now
                    elapsed = max(0.05, now - start_t)
                    speed_bps = int(current / elapsed)
                    emit({
                        "type": "event",
                        "event": "download_progress",
                        "item_id": item_id,
                        "current": current,
                        "total": total,
                        "speed_bps": speed_bps,
                        "prefetch": prefetch,
                    })

                await client.download_media(msg, file_name=str(part_path), progress=prog)
                if not part_path.exists() or part_path.stat().st_size == 0:
                    return {"ok": False, "item_id": item_id, "error": "Dosya indirilemedi."}
                os.replace(str(part_path), str(dest_path))
                return {
                    "ok": True,
                    "item_id": item_id,
                    "path": str(dest_path),
                    "size": dest_path.stat().st_size,
                    "prefetch": prefetch,
                }
            except asyncio.CancelledError:
                try:
                    if part_path.exists():
                        part_path.unlink()
                except Exception:
                    pass
                return {"ok": False, "item_id": item_id, "cancelled": True, "error": "İndirme iptal edildi."}
            except FloodWait as fw:
                return {"ok": False, "item_id": item_id, "error": f"Telegram hız sınırı: {fw.value} sn bekleyin."}
            except Exception as exc:
                try:
                    if part_path.exists():
                        part_path.unlink()
                except Exception:
                    pass
                return {"ok": False, "item_id": item_id, "error": str(exc)}
            finally:
                self.download_tasks.pop(item_id, None)

        existing = self.download_tasks.get(item_id)
        if existing and not existing.done():
            return await existing

        task = asyncio.create_task(_run_dl())
        self.download_tasks[item_id] = task
        return await task

    async def handle_cancel(self, req: dict) -> dict:
        item_id = str(req.get("item_id") or "").strip()
        task = self.download_tasks.get(item_id)
        if task and not task.done():
            task.cancel()
            return {"ok": True, "cancelled": True, "item_id": item_id}
        return {"ok": True, "cancelled": False, "item_id": item_id}

    async def handle_fetch_thumb(self, req: dict) -> dict:
        item_id = str(req.get("item_id") or "").strip()
        chat_id = int(req.get("chat_id") or 0)
        message_id = int(req.get("message_id") or 0)
        dest_path = Path(str(req.get("dest_path") or ""))
        if not item_id or not chat_id or not message_id or not str(dest_path):
            return {"ok": False, "error": "Eksik parametre."}
        if dest_path.exists() and dest_path.stat().st_size > 0:
            return {"ok": True, "item_id": item_id, "path": str(dest_path)}

        async with self.thumb_sem:
            try:
                client = await self._ensure_client(
                    int(req.get("api_id") or self.api_id or 0),
                    str(req.get("api_hash") or self.api_hash or ""),
                )
                me = await self._get_me_safe()
                if me is None:
                    return {"ok": False, "error": "Oturum açık değil."}
                msg = await client.get_messages(chat_id, message_id)
                doc = getattr(msg, "document", None) if msg else None
                thumbs = getattr(doc, "thumbs", None) if doc else None
                if not thumbs:
                    return {"ok": False, "no_thumb": True}
                best_thumb = thumbs[-1]
                dest_path.parent.mkdir(parents=True, exist_ok=True)
                part = Path(str(dest_path) + ".part")
                await client.download_media(best_thumb.file_id, file_name=str(part))
                if part.exists() and part.stat().st_size > 0:
                    os.replace(str(part), str(dest_path))
                    return {"ok": True, "item_id": item_id, "path": str(dest_path)}
                return {"ok": False, "no_thumb": True}
            except Exception as exc:
                return {"ok": False, "error": str(exc)}

    async def shutdown(self) -> None:
        for task in list(self.download_tasks.values()):
            if not task.done():
                task.cancel()
        if self.client is not None:
            try:
                if self.client.is_connected:
                    await self.client.disconnect()
            except Exception:
                pass
            self.client = None


async def dispatch_one(bridge: Bridge, req: dict) -> None:
    req_id = req.get("id")
    cmd = str(req.get("cmd") or "").strip()
    try:
        if cmd == "status":
            res = await bridge.handle_status(req)
        elif cmd == "auth_send_code":
            res = await bridge.handle_auth_send_code(req)
        elif cmd == "auth_sign_in":
            res = await bridge.handle_auth_sign_in(req)
        elif cmd == "auth_2fa":
            res = await bridge.handle_auth_2fa(req)
        elif cmd == "logout":
            res = await bridge.handle_logout(req)
        elif cmd == "sync_catalog":
            res = await bridge.handle_sync_catalog(req)
        elif cmd == "download":
            res = await bridge.handle_download(req)
        elif cmd == "cancel":
            res = await bridge.handle_cancel(req)
        elif cmd == "fetch_thumb":
            res = await bridge.handle_fetch_thumb(req)
        else:
            res = {"ok": False, "error": f"Bilinmeyen komut: {cmd}"}
    except Exception as exc:
        res = {"ok": False, "error": str(exc)}

    out = {"type": "res", "id": req_id}
    out.update(res)
    emit(out)


async def main() -> None:
    data_dir = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        os.environ.get("LOCALAPPDATA", os.path.expanduser("~")), "Kare", "cloud"
    )
    bridge = Bridge(data_dir)
    emit({"type": "ready", "installed": Client is not None})

    loop = asyncio.get_running_loop()
    tasks = set()

    while True:
        line = await loop.run_in_executor(None, sys.stdin.readline)
        if not line:
            break
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception:
            continue
        if req.get("cmd") == "shutdown":
            break
        t = asyncio.create_task(dispatch_one(bridge, req))
        tasks.add(t)
        t.add_done_callback(tasks.discard)

    await bridge.shutdown()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass

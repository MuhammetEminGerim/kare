<p align="center">
  <img src="assets/banner.svg" alt="Kare — Windows için çevrimdışı çizgi roman okuyucu" width="100%">
</p>

<p align="center">
  <strong>Kurulum gerektirmeyen, hızlı ve tamamen yerel CBZ / CBR çizgi roman ve manga okuyucu.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011-0078D6?style=flat-square&logo=windows&logoColor=white" alt="Windows 10/11">
  <img src="https://img.shields.io/badge/Bi%C3%A7im-CBZ%20%7C%20CBR%20%7C%20ZIP%20%7C%20RAR-f0a63c?style=flat-square" alt="CBZ CBR ZIP RAR">
  <img src="https://img.shields.io/badge/Gizlilik-%25100%20%C3%87evrimd%C4%B1%C5%9F%C4%B1-2ea043?style=flat-square" alt="%100 Çevrimdışı">
  <a href="https://github.com/MuhammetEminGerim/kare/actions/workflows/build.yml"><img src="https://github.com/MuhammetEminGerim/kare/actions/workflows/build.yml/badge.svg" alt="Build Windows Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/Lisans-MIT-blue?style=flat-square" alt="MIT Lisansı"></a>
</p>

---

**Kare**, Windows için C# WinForms + Microsoft Edge WebView2 ile yazılmış hafif bir masaüstü çizgi roman okuyucusudur. Dosyalar hiçbir yere yüklenmez, internet bağlantısı veya yönetici izni gerekmez. Sadece pencereyi açıp arşivini sürüklemen yeterli.

## ✨ Öne Çıkan Özellikler

| Kategori | Özellikler |
| :--- | :--- |
| **Arşiv ve Görseller** | `.cbz` / `.zip`, `.cbr` / `.rar` (RAR4/RAR5), **`.pdf`** (PyMuPDF ile sayfa bazlı anlık render) ve **`.epub`** (görsel tabanlı çizgi romanlar doğrudan Kare içinde, metin tabanlı romanlar sistem okuyucusunda) açılır. |
| **Telegram Bulut Kütüphanesi** | `kurigram + tgcrypto` MTProto köprüsü ile gizli Telegram Forum grubundaki arşivi indirmeden **Seri Kartları** ve **Klasör Ağacı** görünümünde gezme, tek tıkla `#KARE_CATALOG` / `#KARE_COVERS` senkronizasyonu, canlı `%` / `MB/sn` indirme, ayarlanabilir **LRU önbellek**, **Çevrimdışı Sabitle**, **arka planda sonraki sayı Prefetch** ve DPAPI şifreli yerel kimlik saklama. |
| **Okuma Modları** | Tek sayfa, **çift sayfa** (kapak ayrı tutma + `P` ile eşleşme kaydırma), **sağdan sola (manga / RTL)** ve kesintisiz **dikey şerit / webtoon (`S`)** modu. |
| **Tam Ekran ve Sade Arayüz** | Pencere başlık çubuğuyla birleşmiş ince üst bar; okuma sırasında **otomatik gizlenen** yüzer çubuklar (`H` ile sabitlenir), gizli modda en altta **`2px` amber ilerleme çizgisi** ve görev çubuğunu tamamen kapatan gerçek tam ekran (`F` / `F11`). |
| **Ergonomi ve Araçlar** | **Büyüteç / Loupe** (`Z` veya sağ tık basılı tut, tekerlekle `1.4×–4.5×`), **otomatik beyaz/koyu kenar kırpma (`C`)**, **Ton / Gece filtresi** (parlaklık, kontrast, sıcak ton), **akıllı tekerlek** (sayfa dibine/başına gelince sonraki/önceki sayfaya geçiş), **slider önizlemesi** ve **`G` ile sayfaya atlama**. |
| **Kütüphane ve Seri Akışı** | Kapaklı **Son Okunanlar** rafı, **“Kaldığın yerden devam et”** kartı, ilerleme yüzdesi, aynı klasörde **önceki/sonraki sayıya** tek tıkla veya `[` / `]` ile geçiş ve **kitap bazlı ayar hafızası**. |
| **Windows Entegrasyonu** | `Ayarlar → Windows Entegrasyonu` altından yönetici izni gerektirmeden `.cbz` ve `.cbr` için “Birlikte Aç” kaydı. |

## ⌨️ Klavye Kısayolları

| Tuş | İşlev |
| :--- | :--- |
| `→` / `Boşluk` / `D` | Sonraki sayfa *(RTL modunda yön tersine döner)* |
| `←` / `A` | Önceki sayfa |
| `[` / `]` | Aynı klasörde önceki / sonraki sayı |
| `Home` / `End` | İlk / son sayfa |
| `G` | Sayfa numarasına git |
| `S` | Dikey şerit (webtoon) modu |
| `C` | Beyaz / koyu kenar kırpma |
| `P` | Çift sayfa eşleşmesini 1 sayfa kaydır |
| `Z` / **Sağ tık basılı tut** | Büyüteç *(açıkken tekerlek: büyütme oranı)* |
| `H` | Üst / alt çubukları sabitle veya otomatik gizle |
| `Ctrl` + **Tekerlek** / `+` / `−` / `0` | Yakınlaştır / uzaklaştır / sığdır |
| `T` | Küçük resim (sayfa) panelini aç / kapat |
| `F` / `F11` | Gerçek tam ekran *(görev çubuğunu kapatır)* |
| `Backspace` | Ana menü / Kütüphane ekranına dön |
| `O` | Dosya aç |
| `?` | Kısayol yardımı |
| `Esc` | Açık panel / büyüteç / atlama kutusu / tam ekrandan çık |

## 📦 Desteklenen Biçimler

- **Arşivler ve Kitaplar:** `.cbz`, `.zip`, `.cbr`, `.rar`, `.pdf`, `.epub` *(şifreli arşivler ve `.cb7` / `.7z` desteklenmez; metin tabanlı `.epub` dosyaları sistem okuyucusunda açılır)*
- **Görseller:** `.jpg`, `.jpeg`, `.jpe`, `.jfif`, `.png`, `.gif`, `.webp`, `.avif`, `.bmp`, `.jxl`

> **Not:** Windows 10/11’de Microsoft Edge ile birlikte gelen **WebView2 Runtime** kullanılır; ayrıca kurulum gerekmez. CBR/RAR dosyaları için sistemde sırasıyla `UnRAR.exe` (WinRAR), `7z.exe` (7-Zip) veya Windows’un yerleşik `tar.exe` aracı kullanılır.

## 🚀 Çalıştırma ve Derleme

### Taşınabilir Çalıştırma
`Kare.exe`, `app/` klasörü ve yanındaki 3 DLL (`Microsoft.Web.WebView2.Core.dll`, `Microsoft.Web.WebView2.WinForms.dll`, `WebView2Loader.dll`) aynı klasörde olduğu sürece taşınabilir olarak her yerden çalışır.

Komut satırından doğrudan dosya açmak için:
```powershell
.\Kare.exe "C:\CizgiRoman\OrnekSayi.cbr"
```

### Kaynaktan Derleme
Ek SDK veya Visual Studio kurulumu gerekmez; .NET Framework `csc.exe` yeterlidir:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\src\build.ps1
```
Betik, eksik WebView2 DLL’lerini NuGet’ten otomatik indirir, simgeyi üretir ve `Kare.exe` dosyasını derler.

## 🏗️ Mimari

```mermaid
flowchart LR
    subgraph Win["C# WinForms (Kare.cs)"]
        Host["Pencere, Tam Ekran, Dosya İlişkilendirme"]
        Rar["ArchiveHelper (UnRAR / 7z / tar)"]
        Lib["LibraryStore (library.json + covers/)"]
    end

    subgraph Web["WebView2 Arayüz (app/)"]
        UI["HTML / CSS / JS Okuyucu"]
        Zip["zip.js (DecompressionStream)"]
        View["viewer.js (Önbellek, Şerit, Auto-trim)"]
    end

    Host -- "kare.local (sanal klasör)" --> UI
    Rar -- "kare.archive (CORS)" --> View
    Lib -- "kare.archive/__lib/cover/*" --> UI
    Zip --> View
```

## 📁 Proje Yapısı

```text
.
├── app/
│   ├── index.html          # Okuyucu ve kütüphane arayüzü
│   ├── css/style.css       # Koyu tema, yüzer çubuklar, şerit/raf stilleri
│   └── js/
│       ├── zip.js          # ZIP/CBZ ayrıştırma ve sihirli bayt tespiti
│       ├── viewer.js       # Sayfa önbelleği, şerit modu, auto-trim, zoom
│       ├── app.js          # Kütüphane rafı, masaüstü köprüsü, ayar hafızası
│       └── ui.js           # Kısayollar, büyüteç, akıllı tekerlek, sürükle-bırak
├── src/
│   ├── Kare.cs             # WinForms + WebView2 masaüstü katmanı
│   ├── app.manifest        # DPI ve Windows uyumluluk bildirimi
│   ├── make-icon.ps1       # Uygulama simgesi üretici
│   ├── icon.ico            # Uygulama simgesi
│   └── build.ps1           # Otomatik WebView2 + csc.exe derleme betiği
├── assets/
│   ├── banner.svg          # README kapak görseli
│   └── logo.svg            # Uygulama logosu
├── .github/workflows/
│   └── build.yml           # Windows GitHub Actions derleme ve paketleme
├── CHANGELOG.md
└── LICENSE
```

## 🔒 Gizlilik ve Veri Depolama

Tüm veriler yalnızca kendi bilgisayarında saklanır:
- **Kütüphane ve kapaklar:** `%LOCALAPPDATA%\Kare\library.json` ve `%LOCALAPPDATA%\Kare\covers\`
- **Okuma ayarları ve WebView2 verisi:** `%LOCALAPPDATA%\Kare\WebView2\`
- **Geçici CBR/RAR oturumları:** `%TEMP%\Kare\sessions\` *(kitap değişince veya uygulama kapanınca otomatik temizlenir)*

## 📄 Lisans

Bu proje [MIT Lisansı](LICENSE) ile lisanslanmıştır.

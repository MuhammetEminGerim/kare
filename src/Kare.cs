using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace Kare
{
    internal static class Program
    {
        internal static readonly Color BackgroundColor = Color.FromArgb(11, 13, 16);
        internal static readonly Color TitleBarColor = Color.FromArgb(14, 17, 22);
        internal static readonly Color LineColor = Color.FromArgb(28, 34, 43);
        internal static readonly Color TextColor = Color.FromArgb(235, 238, 242);
        internal static readonly Color MutedColor = Color.FromArgb(158, 168, 179);
        internal static readonly Color AccentColor = Color.FromArgb(240, 166, 60);

        [STAThread]
        private static void Main(string[] args)
        {
            string initialFile = null;
            if (args != null && args.Length > 0 && !string.IsNullOrEmpty(args[0]))
            {
                try
                {
                    string candidate = Path.GetFullPath(args[0]);
                    if (File.Exists(candidate))
                    {
                        initialFile = candidate;
                    }
                }
                catch
                {
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm(initialFile));
        }
    }

    internal sealed class ArchivePage
    {
        public int Index;
        public string RelativePath;
        public string FullPath;
        public string Mime;
    }

    internal sealed class ArchiveSession
    {
        public string Id;
        public string RootDir;
        public string SourcePath;
        public string Name;
        public long Size;
        public long LastModified;
        public string Kind;
        public List<ArchivePage> Pages;

        public void Cleanup()
        {
            if (string.IsNullOrEmpty(RootDir))
            {
                return;
            }
            try
            {
                if (Directory.Exists(RootDir))
                {
                    Directory.Delete(RootDir, true);
                }
            }
            catch
            {
            }
        }
    }

    internal sealed class NaturalPageComparer : IComparer<ArchivePage>
    {
        [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)]
        private static extern int StrCmpLogicalW(string x, string y);

        public int Compare(ArchivePage a, ArchivePage b)
        {
            if (ReferenceEquals(a, b)) return 0;
            if (a == null) return -1;
            if (b == null) return 1;
            return StrCmpLogicalW(a.RelativePath ?? string.Empty, b.RelativePath ?? string.Empty);
        }
    }

    internal sealed class NaturalStringComparer : IComparer<string>
    {
        [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)]
        private static extern int StrCmpLogicalW(string x, string y);

        public int Compare(string x, string y)
        {
            return StrCmpLogicalW(x ?? string.Empty, y ?? string.Empty);
        }
    }

    internal sealed class NeighborPair
    {
        public string PrevPath;
        public string PrevName;
        public string NextPath;
        public string NextName;
    }

    internal sealed class LibraryEntry
    {
        public string Id;
        public string Path;
        public string Name;
        public string Kind;
        public long Size;
        public long LastModified;
        public int Page;
        public int PageCount;
        public long LastOpened;
        public bool HasCover;
    }

    internal static class LibraryStore
    {
        private static readonly object Sync = new object();
        private const int MaxEntries = 36;

        private static string BaseDir
        {
            get
            {
                return Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Kare");
            }
        }

        private static string JsonPath
        {
            get { return Path.Combine(BaseDir, "library.json"); }
        }

        private static string CoversDir
        {
            get { return Path.Combine(BaseDir, "covers"); }
        }

        internal static string ComputeId(string filePath)
        {
            string norm;
            try
            {
                norm = Path.GetFullPath(filePath).ToLowerInvariant();
            }
            catch
            {
                norm = (filePath ?? string.Empty).ToLowerInvariant();
            }
            using (SHA1 sha = SHA1.Create())
            {
                byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(norm));
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < 12 && i < hash.Length; i++)
                {
                    sb.Append(hash[i].ToString("x2", CultureInfo.InvariantCulture));
                }
                return sb.ToString();
            }
        }

        private static bool IsSafeId(string id)
        {
            if (string.IsNullOrEmpty(id) || id.Length > 48) return false;
            for (int i = 0; i < id.Length; i++)
            {
                char c = id[i];
                bool ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
                if (!ok) return false;
            }
            return true;
        }

        internal static List<LibraryEntry> Load()
        {
            lock (Sync)
            {
                return LoadLocked();
            }
        }

        private static List<LibraryEntry> LoadLocked()
        {
            List<LibraryEntry> list = new List<LibraryEntry>();
            try
            {
                if (!File.Exists(JsonPath)) return list;
                string raw = File.ReadAllText(JsonPath, Encoding.UTF8);
                int idx = 0;
                while (idx < raw.Length)
                {
                    int objStart = raw.IndexOf('{', idx);
                    if (objStart < 0) break;
                    int objEnd = FindObjectEnd(raw, objStart);
                    if (objEnd < 0) break;
                    string obj = raw.Substring(objStart, objEnd - objStart + 1);
                    idx = objEnd + 1;

                    LibraryEntry entry = new LibraryEntry();
                    entry.Id = ArchiveHelper.JsonGetString(obj, "id");
                    entry.Path = ArchiveHelper.JsonGetString(obj, "path");
                    entry.Name = ArchiveHelper.JsonGetString(obj, "name");
                    entry.Kind = ArchiveHelper.JsonGetString(obj, "kind") ?? "zip";
                    entry.Size = ArchiveHelper.JsonGetLong(obj, "size");
                    entry.LastModified = ArchiveHelper.JsonGetLong(obj, "lastModified");
                    entry.Page = (int)Math.Max(0, ArchiveHelper.JsonGetLong(obj, "page"));
                    entry.PageCount = (int)Math.Max(0, ArchiveHelper.JsonGetLong(obj, "pageCount"));
                    entry.LastOpened = ArchiveHelper.JsonGetLong(obj, "lastOpened");
                    entry.HasCover = ArchiveHelper.JsonGetBool(obj, "hasCover");

                    if (string.IsNullOrEmpty(entry.Id) || string.IsNullOrEmpty(entry.Path)) continue;
                    if (entry.HasCover && GetCoverFile(entry.Id) == null)
                    {
                        entry.HasCover = false;
                    }
                    list.Add(entry);
                }
            }
            catch
            {
            }
            list.Sort(delegate(LibraryEntry a, LibraryEntry b)
            {
                return b.LastOpened.CompareTo(a.LastOpened);
            });
            return list;
        }

        private static int FindObjectEnd(string raw, int start)
        {
            bool inStr = false;
            bool esc = false;
            int depth = 0;
            for (int i = start; i < raw.Length; i++)
            {
                char c = raw[i];
                if (inStr)
                {
                    if (esc) esc = false;
                    else if (c == '\\') esc = true;
                    else if (c == '"') inStr = false;
                    continue;
                }
                if (c == '"') inStr = true;
                else if (c == '{') depth++;
                else if (c == '}')
                {
                    depth--;
                    if (depth == 0) return i;
                }
            }
            return -1;
        }

        private static void SaveLocked(List<LibraryEntry> list)
        {
            try
            {
                Directory.CreateDirectory(BaseDir);
                StringBuilder sb = new StringBuilder(list.Count * 180 + 8);
                sb.Append('[');
                for (int i = 0; i < list.Count; i++)
                {
                    LibraryEntry e = list[i];
                    if (i > 0) sb.Append(',');
                    sb.Append('{');
                    sb.Append("\"id\":\"").Append(ArchiveHelper.JsonEscape(e.Id)).Append('"');
                    sb.Append(",\"path\":\"").Append(ArchiveHelper.JsonEscape(e.Path)).Append('"');
                    sb.Append(",\"name\":\"").Append(ArchiveHelper.JsonEscape(e.Name)).Append('"');
                    sb.Append(",\"kind\":\"").Append(ArchiveHelper.JsonEscape(e.Kind)).Append('"');
                    sb.Append(",\"size\":").Append(e.Size.ToString(CultureInfo.InvariantCulture));
                    sb.Append(",\"lastModified\":").Append(e.LastModified.ToString(CultureInfo.InvariantCulture));
                    sb.Append(",\"page\":").Append(e.Page.ToString(CultureInfo.InvariantCulture));
                    sb.Append(",\"pageCount\":").Append(e.PageCount.ToString(CultureInfo.InvariantCulture));
                    sb.Append(",\"lastOpened\":").Append(e.LastOpened.ToString(CultureInfo.InvariantCulture));
                    sb.Append(",\"hasCover\":").Append(e.HasCover ? "true" : "false");
                    sb.Append('}');
                }
                sb.Append(']');
                File.WriteAllText(JsonPath, sb.ToString(), new UTF8Encoding(false));
            }
            catch
            {
            }
        }

        internal static LibraryEntry UpsertOpened(string filePath, string displayName, string kind, long size, long lastModified)
        {
            if (string.IsNullOrEmpty(filePath) || !File.Exists(filePath)) return null;
            string fullPath;
            try { fullPath = Path.GetFullPath(filePath); }
            catch { fullPath = filePath; }

            string id = ComputeId(fullPath);
            long nowMs = ArchiveHelper.ToUnixTimeMs(DateTime.UtcNow);
            lock (Sync)
            {
                List<LibraryEntry> list = LoadLocked();
                LibraryEntry existing = null;
                for (int i = 0; i < list.Count; i++)
                {
                    if (string.Equals(list[i].Id, id, StringComparison.OrdinalIgnoreCase))
                    {
                        existing = list[i];
                        break;
                    }
                }

                if (existing == null)
                {
                    existing = new LibraryEntry();
                    existing.Id = id;
                    list.Insert(0, existing);
                }

                existing.Path = fullPath;
                existing.Name = !string.IsNullOrEmpty(displayName) ? displayName : Path.GetFileName(fullPath);
                existing.Kind = string.IsNullOrEmpty(kind) ? "zip" : kind;
                if (size > 0) existing.Size = size;
                if (lastModified > 0) existing.LastModified = lastModified;
                existing.LastOpened = nowMs;
                existing.HasCover = GetCoverFile(id) != null;

                list.Sort(delegate(LibraryEntry a, LibraryEntry b)
                {
                    return b.LastOpened.CompareTo(a.LastOpened);
                });
                if (list.Count > MaxEntries)
                {
                    list.RemoveRange(MaxEntries, list.Count - MaxEntries);
                }
                SaveLocked(list);
                return existing;
            }
        }

        internal static void UpdateProgress(string id, string path, int page, int pageCount)
        {
            if (string.IsNullOrEmpty(id) && !string.IsNullOrEmpty(path))
            {
                id = ComputeId(path);
            }
            if (!IsSafeId(id)) return;
            lock (Sync)
            {
                List<LibraryEntry> list = LoadLocked();
                for (int i = 0; i < list.Count; i++)
                {
                    if (string.Equals(list[i].Id, id, StringComparison.OrdinalIgnoreCase))
                    {
                        list[i].Page = Math.Max(0, page);
                        if (pageCount > 0) list[i].PageCount = pageCount;
                        list[i].LastOpened = ArchiveHelper.ToUnixTimeMs(DateTime.UtcNow);
                        SaveLocked(list);
                        break;
                    }
                }
            }
        }

        internal static bool SaveCover(string id, string dataUrl)
        {
            if (!IsSafeId(id) || string.IsNullOrEmpty(dataUrl)) return false;
            int comma = dataUrl.IndexOf(',');
            if (comma <= 0 || comma >= dataUrl.Length - 1) return false;
            string header = dataUrl.Substring(0, comma).ToLowerInvariant();
            string ext = ".webp";
            if (header.IndexOf("image/jpeg") >= 0) ext = ".jpg";
            else if (header.IndexOf("image/png") >= 0) ext = ".png";
            else if (header.IndexOf("image/webp") < 0) return false;

            try
            {
                byte[] bytes = Convert.FromBase64String(dataUrl.Substring(comma + 1));
                if (bytes.Length == 0 || bytes.Length > 1024 * 1024) return false;
                Directory.CreateDirectory(CoversDir);
                string target = Path.Combine(CoversDir, id + ext);
                File.WriteAllBytes(target, bytes);

                lock (Sync)
                {
                    List<LibraryEntry> list = LoadLocked();
                    for (int i = 0; i < list.Count; i++)
                    {
                        if (string.Equals(list[i].Id, id, StringComparison.OrdinalIgnoreCase))
                        {
                            list[i].HasCover = true;
                            SaveLocked(list);
                            break;
                        }
                    }
                }
                return true;
            }
            catch
            {
                return false;
            }
        }

        internal static string GetCoverFile(string id)
        {
            if (!IsSafeId(id)) return null;
            string[] exts = new string[] { ".webp", ".jpg", ".png" };
            for (int i = 0; i < exts.Length; i++)
            {
                string candidate = Path.Combine(CoversDir, id + exts[i]);
                try
                {
                    if (File.Exists(candidate)) return candidate;
                }
                catch
                {
                }
            }
            return null;
        }

        internal static string GetCoverMime(string filePath)
        {
            string ext = (Path.GetExtension(filePath) ?? string.Empty).ToLowerInvariant();
            if (ext == ".jpg") return "image/jpeg";
            if (ext == ".png") return "image/png";
            return "image/webp";
        }

        internal static void Remove(string id)
        {
            if (!IsSafeId(id)) return;
            lock (Sync)
            {
                List<LibraryEntry> list = LoadLocked();
                bool changed = false;
                for (int i = list.Count - 1; i >= 0; i--)
                {
                    if (string.Equals(list[i].Id, id, StringComparison.OrdinalIgnoreCase))
                    {
                        list.RemoveAt(i);
                        changed = true;
                    }
                }
                if (changed) SaveLocked(list);
            }
        }

        internal static string BuildLibraryJson()
        {
            List<LibraryEntry> list = Load();
            StringBuilder sb = new StringBuilder(64 + list.Count * 200);
            sb.Append("{\"type\":\"library-updated\",\"items\":[");
            for (int i = 0; i < list.Count; i++)
            {
                LibraryEntry e = list[i];
                if (i > 0) sb.Append(',');
                bool exists = false;
                try { exists = File.Exists(e.Path); } catch { }
                sb.Append('{');
                sb.Append("\"id\":\"").Append(ArchiveHelper.JsonEscape(e.Id)).Append('"');
                sb.Append(",\"path\":\"").Append(ArchiveHelper.JsonEscape(e.Path)).Append('"');
                sb.Append(",\"name\":\"").Append(ArchiveHelper.JsonEscape(e.Name)).Append('"');
                sb.Append(",\"kind\":\"").Append(ArchiveHelper.JsonEscape(e.Kind)).Append('"');
                sb.Append(",\"size\":").Append(e.Size.ToString(CultureInfo.InvariantCulture));
                sb.Append(",\"lastModified\":").Append(e.LastModified.ToString(CultureInfo.InvariantCulture));
                sb.Append(",\"page\":").Append(e.Page.ToString(CultureInfo.InvariantCulture));
                sb.Append(",\"pageCount\":").Append(e.PageCount.ToString(CultureInfo.InvariantCulture));
                sb.Append(",\"lastOpened\":").Append(e.LastOpened.ToString(CultureInfo.InvariantCulture));
                sb.Append(",\"hasCover\":").Append(e.HasCover ? "true" : "false");
                sb.Append(",\"exists\":").Append(exists ? "true" : "false");
                sb.Append('}');
            }
            sb.Append("]}");
            return sb.ToString();
        }
    }

    internal static class FileAssocHelper
    {
        private const string ProgId = "Kare.ComicArchive";

        [DllImport("shell32.dll")]
        private static extern void SHChangeNotify(int wEventId, int uFlags, IntPtr dwItem1, IntPtr dwItem2);

        internal static bool IsRegistered()
        {
            try
            {
                string exe = Path.GetFullPath(Application.ExecutablePath);
                using (RegistryKey cmd = Registry.CurrentUser.OpenSubKey(@"Software\Classes\" + ProgId + @"\shell\open\command"))
                {
                    if (cmd == null) return false;
                    string val = cmd.GetValue(null) as string;
                    return !string.IsNullOrEmpty(val) &&
                        val.IndexOf(exe, StringComparison.OrdinalIgnoreCase) >= 0;
                }
            }
            catch
            {
                return false;
            }
        }

        internal static bool Register(out string error)
        {
            error = null;
            try
            {
                string exe = Path.GetFullPath(Application.ExecutablePath);
                string command = "\"" + exe + "\" \"%1\"";

                using (RegistryKey prog = Registry.CurrentUser.CreateSubKey(@"Software\Classes\" + ProgId))
                {
                    prog.SetValue(null, "Çizgi Roman Arşivi (Kare)");
                    prog.SetValue("FriendlyTypeName", "Çizgi Roman Arşivi");
                }
                using (RegistryKey icon = Registry.CurrentUser.CreateSubKey(@"Software\Classes\" + ProgId + @"\DefaultIcon"))
                {
                    icon.SetValue(null, "\"" + exe + "\",0");
                }
                using (RegistryKey cmd = Registry.CurrentUser.CreateSubKey(@"Software\Classes\" + ProgId + @"\shell\open\command"))
                {
                    cmd.SetValue(null, command);
                }

                string exeName = Path.GetFileName(exe);
                using (RegistryKey app = Registry.CurrentUser.CreateSubKey(@"Software\Classes\Applications\" + exeName))
                {
                    app.SetValue("FriendlyAppName", "Kare");
                }
                using (RegistryKey appCmd = Registry.CurrentUser.CreateSubKey(@"Software\Classes\Applications\" + exeName + @"\shell\open\command"))
                {
                    appCmd.SetValue(null, command);
                }
                using (RegistryKey appTypes = Registry.CurrentUser.CreateSubKey(@"Software\Classes\Applications\" + exeName + @"\SupportedTypes"))
                {
                    appTypes.SetValue(".cbz", string.Empty);
                    appTypes.SetValue(".cbr", string.Empty);
                }

                string[] exts = new string[] { ".cbz", ".cbr" };
                for (int i = 0; i < exts.Length; i++)
                {
                    using (RegistryKey owp = Registry.CurrentUser.CreateSubKey(@"Software\Classes\" + exts[i] + @"\OpenWithProgids"))
                    {
                        owp.SetValue(ProgId, new byte[0], RegistryValueKind.None);
                    }
                    using (RegistryKey extKey = Registry.CurrentUser.CreateSubKey(@"Software\Classes\" + exts[i]))
                    {
                        string cur = extKey.GetValue(null) as string;
                        if (string.IsNullOrEmpty(cur))
                        {
                            extKey.SetValue(null, ProgId);
                        }
                    }
                }

                SHChangeNotify(0x08000000, 0x0000, IntPtr.Zero, IntPtr.Zero);
                return true;
            }
            catch (Exception ex)
            {
                error = ex.Message;
                return false;
            }
        }

        internal static string BuildStatusJson(string error)
        {
            bool reg = IsRegistered();
            StringBuilder sb = new StringBuilder(96);
            sb.Append("{\"type\":\"assoc-status\",\"registered\":").Append(reg ? "true" : "false");
            if (!string.IsNullOrEmpty(error))
            {
                sb.Append(",\"error\":\"").Append(ArchiveHelper.JsonEscape(error)).Append('"');
            }
            sb.Append('}');
            return sb.ToString();
        }
    }

    internal sealed class CloudConfig
    {
        public long ApiId;
        public string ApiHash;
        public long ChatId;
        public int TopicId;
        public int CacheLimitMb;
        public bool PrefetchNext;
        public long CoversLastMsgId;

        public CloudConfig()
        {
            ChatId = -1005983252781L;
            TopicId = 1;
            CacheLimitMb = 1024;
            PrefetchNext = true;
            ApiHash = string.Empty;
        }
    }

    internal static class CloudPaths
    {
        internal static string BaseDir
        {
            get
            {
                return Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Kare",
                    "cloud");
            }
        }

        internal static string ConfigPath { get { return Path.Combine(BaseDir, "config.dat"); } }
        internal static string CatalogPath { get { return Path.Combine(BaseDir, "catalog.json"); } }
        internal static string CoversDir { get { return Path.Combine(BaseDir, "covers"); } }
        internal static string CacheDir { get { return Path.Combine(BaseDir, "cache"); } }
        internal static string CacheIndexPath { get { return Path.Combine(BaseDir, "cache-index.json"); } }

        internal static bool IsSafeId(string id)
        {
            if (string.IsNullOrEmpty(id) || id.Length > 64) return false;
            for (int i = 0; i < id.Length; i++)
            {
                char c = id[i];
                bool ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_' || c == '-';
                if (!ok) return false;
            }
            return true;
        }

        internal static string FindCoverFile(string id)
        {
            if (!IsSafeId(id)) return null;
            string[] exts = new string[] { ".webp", ".jpg", ".jpeg", ".png" };
            for (int i = 0; i < exts.Length; i++)
            {
                string candidate = Path.Combine(CoversDir, id + exts[i]);
                try { if (File.Exists(candidate)) return candidate; } catch { }
            }
            return null;
        }

        internal static string GetMime(string path)
        {
            string ext = (Path.GetExtension(path) ?? string.Empty).ToLowerInvariant();
            if (ext == ".webp") return "image/webp";
            if (ext == ".png") return "image/png";
            if (ext == ".jpg" || ext == ".jpeg") return "image/jpeg";
            return "application/octet-stream";
        }
    }

    internal static class CloudConfigStore
    {
        private static readonly object Sync = new object();
        private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("Kare.CloudConfig.v1");

        internal static CloudConfig Load()
        {
            lock (Sync)
            {
                CloudConfig cfg = new CloudConfig();
                try
                {
                    if (!File.Exists(CloudPaths.ConfigPath)) return cfg;
                    byte[] enc = File.ReadAllBytes(CloudPaths.ConfigPath);
                    byte[] raw = ProtectedData.Unprotect(enc, Entropy, DataProtectionScope.CurrentUser);
                    string json = Encoding.UTF8.GetString(raw);
                    cfg.ApiId = ArchiveHelper.JsonGetLong(json, "apiId");
                    cfg.ApiHash = ArchiveHelper.JsonGetString(json, "apiHash") ?? string.Empty;
                    long chatId = ArchiveHelper.JsonGetLong(json, "chatId");
                    if (chatId != 0) cfg.ChatId = chatId;
                    long topicId = ArchiveHelper.JsonGetLong(json, "topicId");
                    if (topicId > 0) cfg.TopicId = (int)topicId;
                    long limit = ArchiveHelper.JsonGetLong(json, "cacheLimitMb");
                    if (limit >= 128) cfg.CacheLimitMb = (int)limit;
                    if (json.IndexOf("\"prefetchNext\"", StringComparison.Ordinal) >= 0)
                    {
                        cfg.PrefetchNext = ArchiveHelper.JsonGetBool(json, "prefetchNext");
                    }
                    cfg.CoversLastMsgId = ArchiveHelper.JsonGetLong(json, "coversLastMsgId");
                }
                catch
                {
                }
                return cfg;
            }
        }

        internal static void Save(CloudConfig cfg)
        {
            if (cfg == null) return;
            lock (Sync)
            {
                try
                {
                    Directory.CreateDirectory(CloudPaths.BaseDir);
                    StringBuilder sb = new StringBuilder(256);
                    sb.Append('{');
                    sb.Append("\"apiId\":").Append(cfg.ApiId.ToString(CultureInfo.InvariantCulture));
                    sb.Append(",\"apiHash\":\"").Append(ArchiveHelper.JsonEscape(cfg.ApiHash ?? string.Empty)).Append('"');
                    sb.Append(",\"chatId\":").Append(cfg.ChatId.ToString(CultureInfo.InvariantCulture));
                    sb.Append(",\"topicId\":").Append(cfg.TopicId.ToString(CultureInfo.InvariantCulture));
                    sb.Append(",\"cacheLimitMb\":").Append(cfg.CacheLimitMb.ToString(CultureInfo.InvariantCulture));
                    sb.Append(",\"prefetchNext\":").Append(cfg.PrefetchNext ? "true" : "false");
                    sb.Append(",\"coversLastMsgId\":").Append(cfg.CoversLastMsgId.ToString(CultureInfo.InvariantCulture));
                    sb.Append('}');
                    byte[] raw = Encoding.UTF8.GetBytes(sb.ToString());
                    byte[] enc = ProtectedData.Protect(raw, Entropy, DataProtectionScope.CurrentUser);
                    File.WriteAllBytes(CloudPaths.ConfigPath, enc);
                }
                catch
                {
                }
            }
        }

        internal static string BuildPublicConfigJson(CloudConfig cfg)
        {
            if (cfg == null) cfg = Load();
            bool hasCatalog = File.Exists(CloudPaths.CatalogPath);
            StringBuilder sb = new StringBuilder(256);
            sb.Append("{\"type\":\"cloud-config\"");
            sb.Append(",\"apiId\":").Append(cfg.ApiId.ToString(CultureInfo.InvariantCulture));
            sb.Append(",\"hasApiHash\":").Append(!string.IsNullOrEmpty(cfg.ApiHash) ? "true" : "false");
            sb.Append(",\"chatId\":").Append(cfg.ChatId.ToString(CultureInfo.InvariantCulture));
            sb.Append(",\"topicId\":").Append(cfg.TopicId.ToString(CultureInfo.InvariantCulture));
            sb.Append(",\"cacheLimitMb\":").Append(cfg.CacheLimitMb.ToString(CultureInfo.InvariantCulture));
            sb.Append(",\"prefetchNext\":").Append(cfg.PrefetchNext ? "true" : "false");
            sb.Append(",\"hasCatalog\":").Append(hasCatalog ? "true" : "false");
            sb.Append('}');
            return sb.ToString();
        }
    }

    internal sealed class CloudCacheEntry
    {
        public string Id;
        public string FileName;
        public long Size;
        public long LastAccessed;
        public bool Pinned;
    }

    internal static class CloudCacheStore
    {
        private static readonly object Sync = new object();

        private static List<CloudCacheEntry> LoadLocked()
        {
            List<CloudCacheEntry> list = new List<CloudCacheEntry>();
            try
            {
                if (!File.Exists(CloudPaths.CacheIndexPath)) return list;
                string raw = File.ReadAllText(CloudPaths.CacheIndexPath, Encoding.UTF8);
                int idx = 0;
                while (idx < raw.Length)
                {
                    int s = raw.IndexOf('{', idx);
                    if (s < 0) break;
                    int e = FindEnd(raw, s);
                    if (e < 0) break;
                    string obj = raw.Substring(s, e - s + 1);
                    idx = e + 1;
                    CloudCacheEntry item = new CloudCacheEntry();
                    item.Id = ArchiveHelper.JsonGetString(obj, "id");
                    item.FileName = ArchiveHelper.JsonGetString(obj, "fileName");
                    item.Size = ArchiveHelper.JsonGetLong(obj, "size");
                    item.LastAccessed = ArchiveHelper.JsonGetLong(obj, "lastAccessed");
                    item.Pinned = ArchiveHelper.JsonGetBool(obj, "pinned");
                    if (!CloudPaths.IsSafeId(item.Id) || string.IsNullOrEmpty(item.FileName)) continue;
                    string full = Path.Combine(CloudPaths.CacheDir, item.FileName);
                    if (!File.Exists(full)) continue;
                    list.Add(item);
                }
            }
            catch
            {
            }
            return list;
        }

        private static int FindEnd(string raw, int start)
        {
            bool inStr = false;
            bool esc = false;
            int depth = 0;
            for (int i = start; i < raw.Length; i++)
            {
                char c = raw[i];
                if (inStr)
                {
                    if (esc) esc = false;
                    else if (c == '\\') esc = true;
                    else if (c == '"') inStr = false;
                    continue;
                }
                if (c == '"') inStr = true;
                else if (c == '{') depth++;
                else if (c == '}')
                {
                    depth--;
                    if (depth == 0) return i;
                }
            }
            return -1;
        }

        private static void SaveLocked(List<CloudCacheEntry> list)
        {
            try
            {
                Directory.CreateDirectory(CloudPaths.BaseDir);
                StringBuilder sb = new StringBuilder(list.Count * 120 + 8);
                sb.Append('[');
                for (int i = 0; i < list.Count; i++)
                {
                    CloudCacheEntry e = list[i];
                    if (i > 0) sb.Append(',');
                    sb.Append("{\"id\":\"").Append(ArchiveHelper.JsonEscape(e.Id)).Append('"');
                    sb.Append(",\"fileName\":\"").Append(ArchiveHelper.JsonEscape(e.FileName)).Append('"');
                    sb.Append(",\"size\":").Append(e.Size.ToString(CultureInfo.InvariantCulture));
                    sb.Append(",\"lastAccessed\":").Append(e.LastAccessed.ToString(CultureInfo.InvariantCulture));
                    sb.Append(",\"pinned\":").Append(e.Pinned ? "true" : "false");
                    sb.Append('}');
                }
                sb.Append(']');
                File.WriteAllText(CloudPaths.CacheIndexPath, sb.ToString(), new UTF8Encoding(false));
            }
            catch
            {
            }
        }

        internal static string GetTargetPath(string id, string ext)
        {
            string cleanExt = (ext ?? string.Empty).Trim().TrimStart('.').ToLowerInvariant();
            if (string.IsNullOrEmpty(cleanExt)) cleanExt = "cbz";
            for (int i = 0; i < cleanExt.Length; i++)
            {
                char c = cleanExt[i];
                if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9'))) { cleanExt = "cbz"; break; }
            }
            return Path.Combine(CloudPaths.CacheDir, id + "." + cleanExt);
        }

        internal static string GetCachedPath(string id)
        {
            if (!CloudPaths.IsSafeId(id)) return null;
            lock (Sync)
            {
                List<CloudCacheEntry> list = LoadLocked();
                for (int i = 0; i < list.Count; i++)
                {
                    if (string.Equals(list[i].Id, id, StringComparison.OrdinalIgnoreCase))
                    {
                        string full = Path.Combine(CloudPaths.CacheDir, list[i].FileName);
                        if (File.Exists(full))
                        {
                            list[i].LastAccessed = ArchiveHelper.ToUnixTimeMs(DateTime.UtcNow);
                            SaveLocked(list);
                            return full;
                        }
                    }
                }
                return null;
            }
        }

        internal static void RegisterCached(string id, string fullPath, bool? pinOverride, int limitMb)
        {
            if (!CloudPaths.IsSafeId(id) || string.IsNullOrEmpty(fullPath) || !File.Exists(fullPath)) return;
            FileInfo info = new FileInfo(fullPath);
            string fileName = Path.GetFileName(fullPath);
            long now = ArchiveHelper.ToUnixTimeMs(DateTime.UtcNow);
            lock (Sync)
            {
                List<CloudCacheEntry> list = LoadLocked();
                CloudCacheEntry entry = null;
                for (int i = 0; i < list.Count; i++)
                {
                    if (string.Equals(list[i].Id, id, StringComparison.OrdinalIgnoreCase))
                    {
                        entry = list[i];
                        break;
                    }
                }
                if (entry == null)
                {
                    entry = new CloudCacheEntry();
                    entry.Id = id;
                    list.Add(entry);
                }
                entry.FileName = fileName;
                entry.Size = info.Length;
                entry.LastAccessed = now;
                if (pinOverride.HasValue) entry.Pinned = pinOverride.Value;

                EvictLocked(list, id, limitMb);
                SaveLocked(list);
            }
        }

        internal static bool SetPinned(string id, bool pinned, int limitMb)
        {
            if (!CloudPaths.IsSafeId(id)) return false;
            lock (Sync)
            {
                List<CloudCacheEntry> list = LoadLocked();
                bool found = false;
                for (int i = 0; i < list.Count; i++)
                {
                    if (string.Equals(list[i].Id, id, StringComparison.OrdinalIgnoreCase))
                    {
                        list[i].Pinned = pinned;
                        list[i].LastAccessed = ArchiveHelper.ToUnixTimeMs(DateTime.UtcNow);
                        found = true;
                        break;
                    }
                }
                if (found)
                {
                    if (!pinned) EvictLocked(list, null, limitMb);
                    SaveLocked(list);
                }
                return found;
            }
        }

        internal static void EvictAllUnpinned()
        {
            lock (Sync)
            {
                List<CloudCacheEntry> list = LoadLocked();
                for (int i = list.Count - 1; i >= 0; i--)
                {
                    if (list[i].Pinned) continue;
                    string full = Path.Combine(CloudPaths.CacheDir, list[i].FileName);
                    try { if (File.Exists(full)) File.Delete(full); } catch { }
                    list.RemoveAt(i);
                }
                SaveLocked(list);
            }
        }

        private static void EvictLocked(List<CloudCacheEntry> list, string protectId, int limitMb)
        {
            long limitBytes = Math.Max(128L, (long)limitMb) * 1024L * 1024L;
            long total = 0;
            for (int i = 0; i < list.Count; i++) total += list[i].Size;
            if (total <= limitBytes) return;

            List<CloudCacheEntry> candidates = new List<CloudCacheEntry>();
            for (int i = 0; i < list.Count; i++)
            {
                if (list[i].Pinned) continue;
                if (!string.IsNullOrEmpty(protectId) && string.Equals(list[i].Id, protectId, StringComparison.OrdinalIgnoreCase)) continue;
                candidates.Add(list[i]);
            }
            candidates.Sort(delegate(CloudCacheEntry a, CloudCacheEntry b)
            {
                return a.LastAccessed.CompareTo(b.LastAccessed);
            });

            for (int i = 0; i < candidates.Count && total > limitBytes; i++)
            {
                CloudCacheEntry victim = candidates[i];
                string full = Path.Combine(CloudPaths.CacheDir, victim.FileName);
                try { if (File.Exists(full)) File.Delete(full); } catch { }
                list.Remove(victim);
                total -= victim.Size;
            }
        }

        internal static string BuildStatusJson(int limitMb)
        {
            lock (Sync)
            {
                List<CloudCacheEntry> list = LoadLocked();
                long total = 0;
                long pinnedBytes = 0;
                int pinnedCount = 0;
                StringBuilder cachedArr = new StringBuilder(128);
                StringBuilder pinnedArr = new StringBuilder(64);
                for (int i = 0; i < list.Count; i++)
                {
                    CloudCacheEntry e = list[i];
                    total += e.Size;
                    if (i > 0) cachedArr.Append(',');
                    cachedArr.Append('"').Append(ArchiveHelper.JsonEscape(e.Id)).Append('"');
                    if (e.Pinned)
                    {
                        pinnedBytes += e.Size;
                        if (pinnedCount > 0) pinnedArr.Append(',');
                        pinnedArr.Append('"').Append(ArchiveHelper.JsonEscape(e.Id)).Append('"');
                        pinnedCount++;
                    }
                }
                StringBuilder sb = new StringBuilder(256 + cachedArr.Length + pinnedArr.Length);
                sb.Append("{\"type\":\"cloud-cache-status\"");
                sb.Append(",\"totalBytes\":").Append(total.ToString(CultureInfo.InvariantCulture));
                sb.Append(",\"pinnedBytes\":").Append(pinnedBytes.ToString(CultureInfo.InvariantCulture));
                sb.Append(",\"count\":").Append(list.Count.ToString(CultureInfo.InvariantCulture));
                sb.Append(",\"pinnedCount\":").Append(pinnedCount.ToString(CultureInfo.InvariantCulture));
                sb.Append(",\"limitMb\":").Append(limitMb.ToString(CultureInfo.InvariantCulture));
                sb.Append(",\"cachedIds\":[").Append(cachedArr.ToString()).Append(']');
                sb.Append(",\"pinnedIds\":[").Append(pinnedArr.ToString()).Append("]}");
                return sb.ToString();
            }
        }
    }

    internal sealed class JsonRpcWorker : IDisposable
    {
        private readonly string _scriptName;
        private readonly string _extraArg;
        private readonly Action<string> _onEvent;
        private readonly object _startLock = new object();
        private readonly object _writeLock = new object();
        private readonly ConcurrentDictionary<string, TaskCompletionSource<string>> _pending =
            new ConcurrentDictionary<string, TaskCompletionSource<string>>();

        private Process _proc;
        private long _seq;
        private bool _disposed;

        public JsonRpcWorker(string scriptName, string extraArg, Action<string> onEvent)
        {
            _scriptName = scriptName;
            _extraArg = extraArg;
            _onEvent = onEvent;
        }

        private static string FindPython()
        {
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            List<string> candidates = new List<string>();
            if (!string.IsNullOrEmpty(local))
            {
                string pyRoot = Path.Combine(local, "Programs", "Python");
                if (Directory.Exists(pyRoot))
                {
                    try
                    {
                        string[] dirs = Directory.GetDirectories(pyRoot, "Python3*");
                        Array.Sort(dirs);
                        for (int i = dirs.Length - 1; i >= 0; i--)
                        {
                            candidates.Add(Path.Combine(dirs[i], "python.exe"));
                        }
                    }
                    catch { }
                }
            }
            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
            string[] parts = pathEnv.Split(Path.PathSeparator);
            for (int i = 0; i < parts.Length; i++)
            {
                string d = (parts[i] ?? string.Empty).Trim();
                if (string.IsNullOrEmpty(d)) continue;
                if (d.IndexOf("WindowsApps", StringComparison.OrdinalIgnoreCase) >= 0) continue;
                candidates.Add(Path.Combine(d, "python.exe"));
            }
            for (int i = 0; i < candidates.Count; i++)
            {
                try { if (File.Exists(candidates[i])) return candidates[i]; } catch { }
            }
            return "python";
        }

        private string FindScriptPath()
        {
            string exeDir = Path.GetDirectoryName(Application.ExecutablePath) ?? string.Empty;
            string[] candidates = new string[]
            {
                Path.Combine(exeDir, "src", _scriptName),
                Path.Combine(exeDir, _scriptName)
            };
            for (int i = 0; i < candidates.Length; i++)
            {
                if (File.Exists(candidates[i])) return candidates[i];
            }
            throw new FileNotFoundException("Yardımcı betik bulunamadı: " + _scriptName);
        }

        private void EnsureStarted()
        {
            lock (_startLock)
            {
                if (_disposed) throw new ObjectDisposedException("JsonRpcWorker");
                if (_proc != null && !_proc.HasExited) return;

                string python = FindPython();
                string script = FindScriptPath();
                string args = "-u \"" + script + "\"";
                if (!string.IsNullOrEmpty(_extraArg))
                {
                    args += " \"" + _extraArg + "\"";
                }

                ProcessStartInfo psi = new ProcessStartInfo(python, args);
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardInput = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                psi.StandardErrorEncoding = Encoding.UTF8;
                psi.EnvironmentVariables["PYTHONUTF8"] = "1";
                psi.EnvironmentVariables["PYTHONIOENCODING"] = "utf-8";

                Process p = new Process();
                p.StartInfo = psi;
                p.Start();
                _proc = p;

                Task.Run(delegate { ReadLoop(p); });
                Task.Run(delegate
                {
                    try { while (p.StandardError.ReadLine() != null) { } } catch { }
                });
            }
        }

        private void ReadLoop(Process p)
        {
            try
            {
                string line;
                while ((line = p.StandardOutput.ReadLine()) != null)
                {
                    if (string.IsNullOrWhiteSpace(line)) continue;
                    string msgType = ArchiveHelper.JsonGetString(line, "type");
                    if (msgType == "res")
                    {
                        string id = ArchiveHelper.JsonGetString(line, "id");
                        TaskCompletionSource<string> tcs;
                        if (!string.IsNullOrEmpty(id) && _pending.TryRemove(id, out tcs))
                        {
                            tcs.TrySetResult(line);
                        }
                    }
                    else if (msgType == "event" && _onEvent != null)
                    {
                        _onEvent(line);
                    }
                }
            }
            catch
            {
            }
            finally
            {
                foreach (KeyValuePair<string, TaskCompletionSource<string>> kv in _pending)
                {
                    TaskCompletionSource<string> tcs;
                    if (_pending.TryRemove(kv.Key, out tcs))
                    {
                        tcs.TrySetException(new InvalidOperationException("Arka plan yardımcı süreci kapandı."));
                    }
                }
            }
        }

        public Task<string> CallAsync(string payloadWithoutId, int timeoutMs)
        {
            EnsureStarted();
            string id = "w" + Interlocked.Increment(ref _seq).ToString(CultureInfo.InvariantCulture);
            TaskCompletionSource<string> tcs = new TaskCompletionSource<string>();
            _pending[id] = tcs;

            string trimmed = (payloadWithoutId ?? "{}").Trim();
            string line;
            if (trimmed.StartsWith("{"))
            {
                line = "{\"id\":\"" + id + "\"," + trimmed.Substring(1);
            }
            else
            {
                line = "{\"id\":\"" + id + "\"}";
            }

            try
            {
                lock (_writeLock)
                {
                    if (_proc == null || _proc.HasExited)
                    {
                        throw new InvalidOperationException("Yardımcı süreç çalışmıyor.");
                    }
                    byte[] bytes = Encoding.UTF8.GetBytes(line + "\n");
                    _proc.StandardInput.BaseStream.Write(bytes, 0, bytes.Length);
                    _proc.StandardInput.BaseStream.Flush();
                }
            }
            catch (Exception ex)
            {
                TaskCompletionSource<string> removed;
                _pending.TryRemove(id, out removed);
                tcs.TrySetException(ex);
                return tcs.Task;
            }

            if (timeoutMs > 0)
            {
                Task.Delay(timeoutMs).ContinueWith(delegate
                {
                    TaskCompletionSource<string> expired;
                    if (_pending.TryRemove(id, out expired))
                    {
                        expired.TrySetException(new TimeoutException("İstek zaman aşımına uğradı."));
                    }
                });
            }
            return tcs.Task;
        }

        public void Dispose()
        {
            _disposed = true;
            Process p = _proc;
            _proc = null;
            if (p != null)
            {
                try
                {
                    if (!p.HasExited)
                    {
                        lock (_writeLock)
                        {
                            byte[] b = Encoding.UTF8.GetBytes("{\"cmd\":\"shutdown\"}\n");
                            p.StandardInput.BaseStream.Write(b, 0, b.Length);
                            p.StandardInput.BaseStream.Flush();
                        }
                        if (!p.WaitForExit(1200)) p.Kill();
                    }
                }
                catch
                {
                    try { if (!p.HasExited) p.Kill(); } catch { }
                }
                try { p.Dispose(); } catch { }
            }
        }
    }

    internal static class ArchiveHelper
    {
        private static readonly HashSet<string> ImageExts = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            ".jpg", ".jpeg", ".jpe", ".jfif", ".png", ".gif", ".webp", ".avif", ".bmp", ".jxl"
        };

        private static readonly Dictionary<string, string> MimeTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { ".jpg", "image/jpeg" },
            { ".jpeg", "image/jpeg" },
            { ".jpe", "image/jpeg" },
            { ".jfif", "image/jpeg" },
            { ".png", "image/png" },
            { ".gif", "image/gif" },
            { ".webp", "image/webp" },
            { ".avif", "image/avif" },
            { ".bmp", "image/bmp" },
            { ".jxl", "image/jxl" }
        };

        internal static bool IsZipMagic(string path)
        {
            byte[] head = ReadMagic(path, 4);
            return head != null && head.Length >= 4 &&
                head[0] == 0x50 && head[1] == 0x4B &&
                (head[2] == 0x03 || head[2] == 0x05 || head[2] == 0x07);
        }

        internal static bool IsRarMagic(string path)
        {
            byte[] head = ReadMagic(path, 7);
            return head != null && head.Length >= 6 &&
                head[0] == 0x52 && head[1] == 0x61 && head[2] == 0x72 &&
                head[3] == 0x21 && head[4] == 0x1A && head[5] == 0x07;
        }

        internal static bool IsPdfMagic(string path)
        {
            byte[] head = ReadMagic(path, 64);
            if (head == null || head.Length < 5) return false;
            for (int i = 0; i <= head.Length - 5; i++)
            {
                if (head[i] == 0x25 && head[i + 1] == 0x50 && head[i + 2] == 0x44 &&
                    head[i + 3] == 0x46 && head[i + 4] == 0x2D)
                {
                    return true;
                }
            }
            return false;
        }

        internal static string DetectFormat(string path)
        {
            string ext = (Path.GetExtension(path) ?? string.Empty).ToLowerInvariant();

            // 1) Once sihirli baytlara (magic bytes) bak — uzanti yanlis olsa bile gercek bicimle ac.
            if (IsZipMagic(path)) return ext == ".epub" ? "epub" : "zip";
            if (IsRarMagic(path)) return "rar";
            if (IsPdfMagic(path)) return "pdf";

            // 2) Hicbir imza eslesmezse uzantiya don.
            if (ext == ".pdf") return "pdf";
            if (ext == ".epub") return "epub";
            if (ext == ".cbz" || ext == ".zip") return "zip";
            if (ext == ".cbr" || ext == ".rar") return "rar";
            return null;
        }

        private static byte[] ReadMagic(string path, int count)
        {
            try
            {
                using (FileStream fs = File.OpenRead(path))
                {
                    byte[] buf = new byte[count];
                    int read = fs.Read(buf, 0, count);
                    if (read <= 0) return null;
                    if (read < count)
                    {
                        byte[] trimmed = new byte[read];
                        Buffer.BlockCopy(buf, 0, trimmed, 0, read);
                        return trimmed;
                    }
                    return buf;
                }
            }
            catch
            {
                return null;
            }
        }

        internal static ArchiveSession ExtractToSession(string archivePath, string displayName, long size, long lastModified, string existingSessionDir)
        {
            if (string.IsNullOrEmpty(archivePath) || !File.Exists(archivePath))
            {
                throw new InvalidOperationException("Arşiv dosyası bulunamadı.");
            }

            string sessionId = Guid.NewGuid().ToString("N");
            string rootDir = !string.IsNullOrEmpty(existingSessionDir)
                ? existingSessionDir
                : Path.Combine(Path.GetTempPath(), "Kare", "sessions", sessionId);
            string extractDir = Path.Combine(rootDir, "files");
            Directory.CreateDirectory(extractDir);

            bool ok = false;
            try
            {
                ExtractArchiveFiles(archivePath, extractDir);

                string fullExtractRoot = Path.GetFullPath(extractDir);
                if (!fullExtractRoot.EndsWith(Path.DirectorySeparatorChar.ToString()))
                {
                    fullExtractRoot += Path.DirectorySeparatorChar;
                }

                List<ArchivePage> pages = new List<ArchivePage>();
                string[] allFiles = Directory.GetFiles(extractDir, "*", SearchOption.AllDirectories);
                for (int i = 0; i < allFiles.Length; i++)
                {
                    string filePath = Path.GetFullPath(allFiles[i]);
                    if (!filePath.StartsWith(fullExtractRoot, StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }
                    string rel = filePath.Substring(fullExtractRoot.Length).Replace('\\', '/');
                    if (string.IsNullOrEmpty(rel))
                    {
                        continue;
                    }
                    if (rel.StartsWith("__MACOSX/", StringComparison.OrdinalIgnoreCase) ||
                        rel.IndexOf("/__MACOSX/", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        continue;
                    }
                    string fileName = Path.GetFileName(filePath);
                    if (string.IsNullOrEmpty(fileName) || fileName.StartsWith("."))
                    {
                        continue;
                    }
                    string ext = Path.GetExtension(fileName);
                    if (string.IsNullOrEmpty(ext) || !ImageExts.Contains(ext))
                    {
                        continue;
                    }
                    FileInfo info = new FileInfo(filePath);
                    if (!info.Exists || info.Length <= 0)
                    {
                        continue;
                    }

                    string mime;
                    if (!MimeTypes.TryGetValue(ext, out mime))
                    {
                        mime = "application/octet-stream";
                    }

                    ArchivePage page = new ArchivePage();
                    page.RelativePath = rel;
                    page.FullPath = filePath;
                    page.Mime = mime;
                    pages.Add(page);
                }

                if (pages.Count == 0)
                {
                    throw new InvalidOperationException("Arşivde okunabilir görsel bulunamadı.");
                }

                pages.Sort(new NaturalPageComparer());
                for (int i = 0; i < pages.Count; i++)
                {
                    pages[i].Index = i;
                }

                FileInfo srcInfo = new FileInfo(archivePath);
                long finalSize = size > 0 ? size : (srcInfo.Exists ? srcInfo.Length : 0);
                long finalLm = lastModified > 0
                    ? lastModified
                    : (srcInfo.Exists ? ToUnixTimeMs(srcInfo.LastWriteTimeUtc) : 0);

                ArchiveSession session = new ArchiveSession();
                session.Id = sessionId;
                session.RootDir = rootDir;
                session.SourcePath = string.IsNullOrEmpty(existingSessionDir) ? Path.GetFullPath(archivePath) : null;
                session.Name = !string.IsNullOrEmpty(displayName) ? displayName : Path.GetFileName(archivePath);
                session.Size = finalSize;
                session.LastModified = finalLm;
                session.Kind = "rar";
                session.Pages = pages;
                ok = true;
                return session;
            }
            finally
            {
                if (!ok)
                {
                    try
                    {
                        if (Directory.Exists(rootDir))
                        {
                            Directory.Delete(rootDir, true);
                        }
                    }
                    catch
                    {
                    }
                }
            }
        }

        internal static long ToUnixTimeMs(DateTime utc)
        {
            DateTime epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);
            return (long)(utc - epoch).TotalMilliseconds;
        }

        internal static bool IsSupportedArchiveExtension(string filePath)
        {
            string ext = (Path.GetExtension(filePath) ?? string.Empty).ToLowerInvariant();
            return ext == ".cbz" || ext == ".cbr" || ext == ".zip" || ext == ".rar" || ext == ".pdf" || ext == ".epub";
        }

        internal static NeighborPair GetNeighbors(string filePath)
        {
            NeighborPair pair = new NeighborPair();
            if (string.IsNullOrEmpty(filePath)) return pair;
            try
            {
                string full = Path.GetFullPath(filePath);
                string dir = Path.GetDirectoryName(full);
                if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return pair;

                string[] files = Directory.GetFiles(dir);
                List<string> archives = new List<string>();
                for (int i = 0; i < files.Length; i++)
                {
                    if (IsSupportedArchiveExtension(files[i]))
                    {
                        archives.Add(Path.GetFullPath(files[i]));
                    }
                }
                if (archives.Count < 2) return pair;

                NaturalStringComparer cmp = new NaturalStringComparer();
                archives.Sort(delegate(string a, string b)
                {
                    return cmp.Compare(Path.GetFileName(a), Path.GetFileName(b));
                });

                int currentIdx = -1;
                for (int i = 0; i < archives.Count; i++)
                {
                    if (string.Equals(archives[i], full, StringComparison.OrdinalIgnoreCase))
                    {
                        currentIdx = i;
                        break;
                    }
                }
                if (currentIdx < 0) return pair;

                if (currentIdx > 0)
                {
                    pair.PrevPath = archives[currentIdx - 1];
                    pair.PrevName = Path.GetFileName(pair.PrevPath);
                }
                if (currentIdx + 1 < archives.Count)
                {
                    pair.NextPath = archives[currentIdx + 1];
                    pair.NextName = Path.GetFileName(pair.NextPath);
                }
            }
            catch
            {
            }
            return pair;
        }

        private static void ExtractArchiveFiles(string archivePath, string extractDir)
        {
            string unrar = FindUnrar();
            string sevenZip = Find7Zip();
            string tar = FindTar();

            if (string.IsNullOrEmpty(unrar) && string.IsNullOrEmpty(sevenZip) && string.IsNullOrEmpty(tar))
            {
                throw new InvalidOperationException(
                    "CBR / RAR açmak için UnRAR, 7-Zip veya Windows tar aracı bulunamadı.");
            }

            string lastError = null;
            string destWithSlash = extractDir.EndsWith("\\") ? extractDir : (extractDir + "\\");

            if (!string.IsNullOrEmpty(unrar))
            {
                int code;
                string err;
                string args = string.Format("x -o+ -inul -p- \"{0}\" \"{1}\"", archivePath, destWithSlash);
                if (RunExtractor(unrar, args, out code, out err))
                {
                    if (code == 0)
                    {
                        return;
                    }
                    if (code == 11 || IsPasswordError(err))
                    {
                        throw new InvalidOperationException("Şifreli CBR / RAR arşivleri desteklenmiyor.");
                    }
                    lastError = err;
                }
            }

            if (!string.IsNullOrEmpty(sevenZip))
            {
                int code;
                string err;
                string args = string.Format("x -y -p- -o\"{0}\" \"{1}\"", extractDir, archivePath);
                if (RunExtractor(sevenZip, args, out code, out err))
                {
                    if (code == 0)
                    {
                        return;
                    }
                    if (IsPasswordError(err))
                    {
                        throw new InvalidOperationException("Şifreli CBR / RAR arşivleri desteklenmiyor.");
                    }
                    lastError = err;
                }
            }

            if (!string.IsNullOrEmpty(tar))
            {
                int code;
                string err;
                string args = string.Format("-xf \"{0}\" -C \"{1}\"", archivePath, extractDir);
                if (RunExtractor(tar, args, out code, out err))
                {
                    if (code == 0)
                    {
                        return;
                    }
                    if (IsPasswordError(err))
                    {
                        throw new InvalidOperationException("Şifreli CBR / RAR arşivleri desteklenmiyor.");
                    }
                    lastError = err;
                }
            }

            if (!string.IsNullOrEmpty(lastError))
            {
                throw new InvalidOperationException("CBR / RAR arşivi açılamadı. Dosya bozuk veya desteklenmeyen bir biçimde olabilir.");
            }
            throw new InvalidOperationException("CBR / RAR arşivi açılamadı.");
        }

        private static bool IsPasswordError(string text)
        {
            if (string.IsNullOrEmpty(text)) return false;
            string low = text.ToLowerInvariant();
            return low.IndexOf("password", StringComparison.Ordinal) >= 0 ||
                low.IndexOf("encrypted", StringComparison.Ordinal) >= 0 ||
                low.IndexOf("parola", StringComparison.Ordinal) >= 0 ||
                low.IndexOf("şifre", StringComparison.Ordinal) >= 0;
        }

        private static bool RunExtractor(string exePath, string args, out int exitCode, out string stderr)
        {
            exitCode = -1;
            stderr = string.Empty;
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = exePath;
                psi.Arguments = args;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardInput = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;

                using (Process proc = Process.Start(psi))
                {
                    if (proc == null)
                    {
                        return false;
                    }
                    try { proc.StandardInput.Close(); } catch { }

                    StringBuilder errBuf = new StringBuilder();
                    proc.ErrorDataReceived += delegate(object s, DataReceivedEventArgs ev)
                    {
                        if (ev.Data != null && errBuf.Length < 4096)
                        {
                            errBuf.AppendLine(ev.Data);
                        }
                    };
                    proc.OutputDataReceived += delegate { };
                    proc.BeginErrorReadLine();
                    proc.BeginOutputReadLine();

                    if (!proc.WaitForExit(90000))
                    {
                        try { proc.Kill(); } catch { }
                        stderr = "Zaman aşımı";
                        return true;
                    }
                    proc.WaitForExit();
                    exitCode = proc.ExitCode;
                    stderr = errBuf.ToString().Trim();
                    return true;
                }
            }
            catch (Exception ex)
            {
                stderr = ex.Message;
                return false;
            }
        }

        private static string FindUnrar()
        {
            string appDir = Path.GetDirectoryName(Application.ExecutablePath);
            string[] candidates = new string[]
            {
                Environment.GetEnvironmentVariable("UNRAR_TOOL"),
                appDir == null ? null : Path.Combine(appDir, "UnRAR.exe"),
                @"C:\Program Files\WinRAR\UnRAR.exe",
                @"C:\Program Files (x86)\WinRAR\UnRAR.exe",
                FindOnPath("UnRAR.exe"),
                FindOnPath("unrar.exe")
            };
            return FirstExisting(candidates);
        }

        private static string Find7Zip()
        {
            string appDir = Path.GetDirectoryName(Application.ExecutablePath);
            string[] candidates = new string[]
            {
                appDir == null ? null : Path.Combine(appDir, "7z.exe"),
                @"C:\Program Files\7-Zip\7z.exe",
                @"C:\Program Files (x86)\7-Zip\7z.exe",
                FindOnPath("7z.exe")
            };
            return FirstExisting(candidates);
        }

        private static string FindTar()
        {
            string sysDir = Environment.GetFolderPath(Environment.SpecialFolder.System);
            string[] candidates = new string[]
            {
                string.IsNullOrEmpty(sysDir) ? null : Path.Combine(sysDir, "tar.exe"),
                FindOnPath("tar.exe")
            };
            return FirstExisting(candidates);
        }

        private static string FirstExisting(string[] candidates)
        {
            for (int i = 0; i < candidates.Length; i++)
            {
                string c = candidates[i];
                if (!string.IsNullOrEmpty(c))
                {
                    try
                    {
                        if (File.Exists(c)) return c;
                    }
                    catch
                    {
                    }
                }
            }
            return null;
        }

        private static string FindOnPath(string fileName)
        {
            string pathEnv = Environment.GetEnvironmentVariable("PATH");
            if (string.IsNullOrEmpty(pathEnv)) return null;
            string[] dirs = pathEnv.Split(Path.PathSeparator);
            for (int i = 0; i < dirs.Length; i++)
            {
                string dir = dirs[i];
                if (string.IsNullOrEmpty(dir)) continue;
                try
                {
                    string full = Path.Combine(dir.Trim(), fileName);
                    if (File.Exists(full)) return full;
                }
                catch
                {
                }
            }
            return null;
        }

        internal static string JsonEscape(string value)
        {
            if (value == null) return string.Empty;
            StringBuilder sb = new StringBuilder(value.Length + 8);
            for (int i = 0; i < value.Length; i++)
            {
                char c = value[i];
                switch (c)
                {
                    case '\\': sb.Append("\\\\"); break;
                    case '"': sb.Append("\\\""); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20)
                        {
                            sb.AppendFormat(CultureInfo.InvariantCulture, "\\u{0:x4}", (int)c);
                        }
                        else
                        {
                            sb.Append(c);
                        }
                        break;
                }
            }
            return sb.ToString();
        }

        internal static string BuildSessionJson(string messageType, string requestId, ArchiveSession session, string libId, NeighborPair neighbors)
        {
            StringBuilder sb = new StringBuilder(320 + session.Pages.Count * 64);
            sb.Append('{');
            sb.Append("\"type\":\"").Append(JsonEscape(messageType)).Append('"');
            if (!string.IsNullOrEmpty(requestId))
            {
                sb.Append(",\"requestId\":\"").Append(JsonEscape(requestId)).Append('"');
            }
            sb.Append(",\"sessionId\":\"").Append(JsonEscape(session.Id)).Append('"');
            sb.Append(",\"name\":\"").Append(JsonEscape(session.Name)).Append('"');
            if (!string.IsNullOrEmpty(session.SourcePath))
            {
                sb.Append(",\"filePath\":\"").Append(JsonEscape(session.SourcePath)).Append('"');
            }
            if (!string.IsNullOrEmpty(libId))
            {
                sb.Append(",\"libId\":\"").Append(JsonEscape(libId)).Append('"');
            }
            sb.Append(",\"size\":").Append(session.Size.ToString(CultureInfo.InvariantCulture));
            sb.Append(",\"lastModified\":").Append(session.LastModified.ToString(CultureInfo.InvariantCulture));
            sb.Append(",\"kind\":\"").Append(JsonEscape(session.Kind)).Append('"');
            AppendNeighborsJson(sb, neighbors);
            sb.Append(",\"pages\":[");
            for (int i = 0; i < session.Pages.Count; i++)
            {
                ArchivePage p = session.Pages[i];
                if (i > 0) sb.Append(',');
                sb.Append("{\"index\":").Append(p.Index.ToString(CultureInfo.InvariantCulture));
                sb.Append(",\"name\":\"").Append(JsonEscape(p.RelativePath)).Append('"');
                sb.Append(",\"mime\":\"").Append(JsonEscape(p.Mime)).Append("\"}");
            }
            sb.Append("]}");
            return sb.ToString();
        }

        internal static void AppendNeighborsJson(StringBuilder sb, NeighborPair neighbors)
        {
            if (neighbors == null) return;
            if (!string.IsNullOrEmpty(neighbors.PrevPath))
            {
                sb.Append(",\"prevFile\":{\"path\":\"").Append(JsonEscape(neighbors.PrevPath))
                  .Append("\",\"name\":\"").Append(JsonEscape(neighbors.PrevName)).Append("\"}");
            }
            if (!string.IsNullOrEmpty(neighbors.NextPath))
            {
                sb.Append(",\"nextFile\":{\"path\":\"").Append(JsonEscape(neighbors.NextPath))
                  .Append("\",\"name\":\"").Append(JsonEscape(neighbors.NextName)).Append("\"}");
            }
        }

        internal static bool JsonGetBool(string json, string key)
        {
            if (string.IsNullOrEmpty(json) || string.IsNullOrEmpty(key)) return false;
            string token = "\"" + key + "\"";
            int idx = json.IndexOf(token, StringComparison.Ordinal);
            if (idx < 0) return false;
            int colon = json.IndexOf(':', idx + token.Length);
            if (colon < 0) return false;
            int p = colon + 1;
            while (p < json.Length && char.IsWhiteSpace(json[p])) p++;
            return string.Compare(json, p, "true", 0, 4, StringComparison.OrdinalIgnoreCase) == 0;
        }

        internal static string BuildErrorJson(string messageType, string requestId, string error)
        {
            StringBuilder sb = new StringBuilder(128);
            sb.Append("{\"type\":\"").Append(JsonEscape(messageType)).Append('"');
            if (!string.IsNullOrEmpty(requestId))
            {
                sb.Append(",\"requestId\":\"").Append(JsonEscape(requestId)).Append('"');
            }
            sb.Append(",\"error\":\"").Append(JsonEscape(error ?? "Dosya açılamadı.")).Append("\"}");
            return sb.ToString();
        }

        internal static string JsonGetString(string json, string key)
        {
            if (string.IsNullOrEmpty(json) || string.IsNullOrEmpty(key)) return null;
            string token = "\"" + key + "\"";
            int idx = json.IndexOf(token, StringComparison.Ordinal);
            if (idx < 0) return null;
            int colon = json.IndexOf(':', idx + token.Length);
            if (colon < 0) return null;
            int p = colon + 1;
            while (p < json.Length && char.IsWhiteSpace(json[p])) p++;
            if (p >= json.Length || json[p] != '"') return null;
            p++;
            StringBuilder sb = new StringBuilder();
            while (p < json.Length)
            {
                char c = json[p++];
                if (c == '"') return sb.ToString();
                if (c == '\\' && p < json.Length)
                {
                    char esc = json[p++];
                    switch (esc)
                    {
                        case '"': sb.Append('"'); break;
                        case '\\': sb.Append('\\'); break;
                        case '/': sb.Append('/'); break;
                        case 'b': sb.Append('\b'); break;
                        case 'f': sb.Append('\f'); break;
                        case 'n': sb.Append('\n'); break;
                        case 'r': sb.Append('\r'); break;
                        case 't': sb.Append('\t'); break;
                        case 'u':
                            if (p + 4 <= json.Length)
                            {
                                int code;
                                if (int.TryParse(json.Substring(p, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out code))
                                {
                                    sb.Append((char)code);
                                }
                                p += 4;
                            }
                            break;
                        default: sb.Append(esc); break;
                    }
                }
                else
                {
                    sb.Append(c);
                }
            }
            return null;
        }

        internal static long JsonGetLong(string json, string key)
        {
            if (string.IsNullOrEmpty(json) || string.IsNullOrEmpty(key)) return 0;
            string token = "\"" + key + "\"";
            int idx = json.IndexOf(token, StringComparison.Ordinal);
            if (idx < 0) return 0;
            int colon = json.IndexOf(':', idx + token.Length);
            if (colon < 0) return 0;
            int p = colon + 1;
            while (p < json.Length && char.IsWhiteSpace(json[p])) p++;
            int start = p;
            if (p < json.Length && json[p] == '-') p++;
            while (p < json.Length && char.IsDigit(json[p])) p++;
            if (p <= start) return 0;
            long val;
            return long.TryParse(json.Substring(start, p - start), NumberStyles.Integer, CultureInfo.InvariantCulture, out val)
                ? val
                : 0;
        }
    }

    internal enum CaptionKind
    {
        Minimize,
        Maximize,
        Close
    }

    internal sealed class CaptionButton : Control
    {
        private readonly CaptionKind _kind;
        private bool _hover;

        public bool IsMaximized;

        public CaptionButton(CaptionKind kind)
        {
            _kind = kind;
            Cursor = Cursors.Default;
            TabStop = false;
            SetStyle(
                ControlStyles.UserPaint |
                ControlStyles.AllPaintingInWmPaint |
                ControlStyles.OptimizedDoubleBuffer,
                true);
            SetStyle(ControlStyles.Selectable, false);
        }

        protected override void OnMouseEnter(EventArgs e)
        {
            _hover = true;
            Invalidate();
            base.OnMouseEnter(e);
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            _hover = false;
            Invalidate();
            base.OnMouseLeave(e);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;

            Color back = Parent == null ? Program.TitleBarColor : Parent.BackColor;
            if (_hover)
            {
                back = _kind == CaptionKind.Close
                    ? Color.FromArgb(196, 43, 28)
                    : Color.FromArgb(30, 37, 46);
            }

            using (SolidBrush brush = new SolidBrush(back))
            {
                g.FillRectangle(brush, ClientRectangle);
            }

            Color fg = _hover && _kind == CaptionKind.Close
                ? Color.White
                : Color.FromArgb(214, 222, 231);

            float cx = Width / 2f;
            float cy = Height / 2f;

            using (Pen pen = new Pen(fg, 1.1f))
            {
                if (_kind == CaptionKind.Minimize)
                {
                    g.DrawLine(pen, cx - 5f, cy, cx + 5f, cy);
                }
                else if (_kind == CaptionKind.Maximize)
                {
                    if (IsMaximized)
                    {
                        g.DrawRectangle(pen, cx - 4f, cy - 5f, 7f, 7f);
                        g.DrawRectangle(pen, cx - 6f, cy - 3f, 7f, 7f);
                    }
                    else
                    {
                        g.DrawRectangle(pen, cx - 5f, cy - 5f, 10f, 10f);
                    }
                }
                else
                {
                    g.DrawLine(pen, cx - 5f, cy - 5f, cx + 5f, cy + 5f);
                    g.DrawLine(pen, cx - 5f, cy + 5f, cx + 5f, cy - 5f);
                }
            }
        }
    }

    internal sealed class BackdropPanel : Panel
    {
        // Kenar boşluğundaki fare olaylarını üst formun boyutlandırma
        // bölgesine devretmesi için hit test'i saydam yapar.
        protected override void WndProc(ref Message m)
        {
            if (m.Msg == 0x0084)
            {
                m.Result = (IntPtr)(-1);
                return;
            }
            base.WndProc(ref m);
        }
    }

    internal sealed class MainForm : Form
    {
        private const string VirtualHost = "kare.local";
        private const string StartUrl = "https://kare.local/index.html";
        private const string AppOrigin = "https://kare.local";
        private const string ArchiveHost = "kare.archive";
        private const string ArchiveOrigin = "https://kare.archive";
        private const string RuntimeDownloadUrl = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";

        private readonly string _appDir;
        private readonly string _initialFile;
        private readonly object _sessionLock = new object();
        private readonly WebView2 _webView;
        private readonly BackdropPanel _viewport;
        private readonly Panel _titleBar;
        private readonly Label _titleLabel;
        private readonly CaptionButton _minButton;
        private readonly CaptionButton _maxButton;
        private readonly CaptionButton _closeButton;
        private readonly int _titleBarHeight;
        private readonly int _grip;
        private readonly Padding _viewportPadding;

        private ArchiveSession _currentSession;
        private string _activeZipToken;
        private string _activeZipPath;
        private string _pdfSessionId;
        private string _pdfRootDir;
        private JsonRpcWorker _tgWorker;
        private JsonRpcWorker _pdfWorker;
        private readonly object _workerLock = new object();
        private bool _initialDispatched;
        private Icon _appIcon;
        private Panel _fatalPanel;
        private bool _started;
        private bool _isFullScreen;
        private bool _titleBarWasVisible;
        private FormWindowState _previousWindowState;
        private Rectangle _previousBounds;

        public MainForm(string initialFile)
        {
            _appDir = Path.Combine(Path.GetDirectoryName(Application.ExecutablePath), "app");
            _initialFile = initialFile;
            _titleBarHeight = ScalePx(40);
            _grip = ScalePx(5);
            _viewportPadding = new Padding(_grip, _grip, _grip, _grip);

            Text = "Kare";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(ScalePx(1280), ScalePx(820));
            MinimumSize = new Size(ScalePx(880), ScalePx(560));
            BackColor = Program.BackgroundColor;

            try
            {
                _appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                Icon = _appIcon;
            }
            catch
            {
            }

            SuspendLayout();

            _viewport = new BackdropPanel();
            _viewport.Dock = DockStyle.Fill;
            _viewport.BackColor = Program.BackgroundColor;
            _viewport.Padding = _viewportPadding;
            Controls.Add(_viewport);

            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            _webView.DefaultBackgroundColor = Program.BackgroundColor;
            _webView.AllowExternalDrop = true;
            _viewport.Controls.Add(_webView);

            _titleBar = new Panel();
            _titleBar.Dock = DockStyle.Top;
            _titleBar.Height = _titleBarHeight;
            _titleBar.BackColor = Program.TitleBarColor;
            _titleBar.Visible = false;
            _titleBar.Paint += OnTitleBarPaint;
            _titleBar.MouseDown += OnTitleBarMouseDown;
            _titleBar.MouseDoubleClick += OnTitleBarDoubleClick;
            _titleBar.Resize += delegate { LayoutTitleBar(); };
            Controls.Add(_titleBar);

            _titleLabel = new Label();
            _titleLabel.Text = "Kare";
            _titleLabel.AutoSize = false;
            _titleLabel.BackColor = Program.TitleBarColor;
            _titleLabel.ForeColor = Color.FromArgb(201, 209, 217);
            _titleLabel.Font = new Font("Segoe UI Semibold", 9.75f);
            _titleLabel.TextAlign = ContentAlignment.MiddleLeft;
            _titleLabel.MouseDown += OnTitleBarMouseDown;
            _titleLabel.MouseDoubleClick += OnTitleBarDoubleClick;
            _titleBar.Controls.Add(_titleLabel);

            _minButton = new CaptionButton(CaptionKind.Minimize);
            _minButton.Click += delegate { WindowState = FormWindowState.Minimized; };
            _titleBar.Controls.Add(_minButton);

            _maxButton = new CaptionButton(CaptionKind.Maximize);
            _maxButton.Click += delegate { ToggleMaximize(); };
            _titleBar.Controls.Add(_maxButton);

            _closeButton = new CaptionButton(CaptionKind.Close);
            _closeButton.Click += delegate { Close(); };
            _titleBar.Controls.Add(_closeButton);

            ResumeLayout(false);
            LayoutTitleBar();

            Shown += OnShown;
            Resize += OnFormResize;
            Move += OnFormMove;
            FormClosing += OnFormClosing;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                if (_webView != null)
                {
                    _webView.Dispose();
                }
                if (_appIcon != null)
                {
                    _appIcon.Dispose();
                    _appIcon = null;
                }
            }
            base.Dispose(disposing);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == 0x0084 && !_isFullScreen && WindowState == FormWindowState.Normal)
            {
                Point screen = new Point(
                    unchecked((short)(m.LParam.ToInt32() & 0xFFFF)),
                    unchecked((short)((m.LParam.ToInt32() >> 16) & 0xFFFF)));
                Point p = PointToClient(screen);

                bool left = p.X < _grip;
                bool right = p.X >= ClientSize.Width - _grip;
                bool top = p.Y < _grip;
                bool bottom = p.Y >= ClientSize.Height - _grip;

                if (left || right || top || bottom)
                {
                    int result = 0;
                    if (left && top) result = 13;
                    else if (right && top) result = 14;
                    else if (left && bottom) result = 16;
                    else if (right && bottom) result = 17;
                    else if (left) result = 10;
                    else if (right) result = 11;
                    else if (top) result = 12;
                    else result = 15;

                    m.Result = (IntPtr)result;
                    return;
                }
            }

            base.WndProc(ref m);
        }

        private void OnShown(object sender, EventArgs e)
        {
            MaximizedBounds = Screen.FromControl(this).WorkingArea;
            if (_started)
            {
                return;
            }
            _started = true;
            StartAsync();
        }

        private async void StartAsync()
        {
            if (!File.Exists(Path.Combine(_appDir, "index.html")))
            {
                ShowFatal(
                    "Uygulama dosyaları bulunamadı",
                    "Kare.exe ile aynı klasörde \"app\" klasörü bulunamadı.\r\n\r\n" +
                    "Kare.exe dosyasını app klasöründen ayırmadan birlikte taşıyın.",
                    null,
                    null);
                return;
            }

            string userDataFolder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Kare",
                "WebView2");

            try
            {
                Directory.CreateDirectory(userDataFolder);
            }
            catch
            {
                // WebView2 bir varsayılan klasör kullanmayı deneyecek.
            }

            try
            {
                CoreWebView2EnvironmentOptions options = new CoreWebView2EnvironmentOptions();
                CoreWebView2Environment environment =
                    await CoreWebView2Environment.CreateAsync(null, userDataFolder, options);
                await _webView.EnsureCoreWebView2Async(environment);
            }
            catch (WebView2RuntimeNotFoundException)
            {
                ShowRuntimeMissing();
                return;
            }
            catch (Exception ex)
            {
                ShowFatal(
                    "Kare başlatılamadı",
                    "Okuyucu motoru başlatılırken bir hata oluştu.\r\n\r\n" + ex.Message,
                    null,
                    null);
                return;
            }

            if (IsDisposed || Disposing)
            {
                return;
            }

            CoreWebView2 core = _webView.CoreWebView2;
            if (core == null)
            {
                ShowFatal(
                    "Kare başlatılamadı",
                    "Okuyucu motoru oluşturulamadı. Lütfen uygulamayı yeniden başlatın.",
                    null,
                    null);
                return;
            }

            CoreWebView2Settings settings = core.Settings;
            settings.AreDefaultContextMenusEnabled = false;
            settings.AreDevToolsEnabled = false;
            settings.AreBrowserAcceleratorKeysEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.IsZoomControlEnabled = false;
            settings.IsSwipeNavigationEnabled = false;
            settings.IsPasswordAutosaveEnabled = false;
            settings.IsGeneralAutofillEnabled = false;
            settings.IsNonClientRegionSupportEnabled = true;

            core.SetVirtualHostNameToFolderMapping(
                VirtualHost,
                _appDir,
                CoreWebView2HostResourceAccessKind.Allow);

            core.AddWebResourceRequestedFilter(
                ArchiveOrigin + "/*",
                CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += OnWebResourceRequested;
            core.WebMessageReceived += OnWebMessageReceived;

            core.NewWindowRequested += OnNewWindowRequested;
            core.ContainsFullScreenElementChanged += OnContainsFullScreenElementChanged;
            core.NavigationCompleted += OnNavigationCompleted;
            core.ProcessFailed += OnProcessFailed;
            core.DocumentTitleChanged += OnDocumentTitleChanged;

            try
            {
                core.Navigate(StartUrl);
            }
            catch (Exception ex)
            {
                ShowFatal(
                    "Okuyucu açılamadı",
                    "Arayüz yüklenemedi.\r\n\r\n" + ex.Message,
                    null,
                    null);
            }
        }

        private void OnDocumentTitleChanged(object sender, object e)
        {
            if (IsDisposed)
            {
                return;
            }
            string title = _webView.CoreWebView2 == null ? null : _webView.CoreWebView2.DocumentTitle;
            if (!string.IsNullOrEmpty(title))
            {
                Text = title;
            }
        }

        private void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (e.IsSuccess || IsDisposed || _fatalPanel != null)
            {
                return;
            }
            if (e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled)
            {
                return;
            }
            ShowFatal(
                "Sayfa yüklenemedi",
                "Arayüz dosyaları açılırken bir sorun oluştu (" + e.WebErrorStatus + ").\r\n\r\n" +
                "app klasörünün Kare.exe ile aynı yerde ve eksiksiz olduğundan emin olun.",
                null,
                null);
        }

        private void OnProcessFailed(object sender, CoreWebView2ProcessFailedEventArgs e)
        {
            if (IsDisposed || Disposing || _fatalPanel != null)
            {
                return;
            }
            ShowFatal(
                "Okuyucu beklenmedik şekilde durdu",
                "Görüntüleme motoru kapandı (" + e.ProcessFailedKind + ").\r\n\r\n" +
                "Uygulamayı kapatıp yeniden açmayı deneyin.",
                null,
                null);
        }

        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
            OpenExternal(e.Uri);
        }

        private void OnContainsFullScreenElementChanged(object sender, object e)
        {
            if (IsDisposed || _webView.CoreWebView2 == null)
            {
                return;
            }
            SetFullScreen(_webView.CoreWebView2.ContainsFullScreenElement);
        }

        private void SetFullScreen(bool nowFullScreen)
        {
            if (IsDisposed || nowFullScreen == _isFullScreen)
            {
                return;
            }

            _isFullScreen = nowFullScreen;
            if (nowFullScreen)
            {
                _previousWindowState = WindowState;
                _previousBounds = _previousWindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                _titleBarWasVisible = _titleBar.Visible;
                _titleBar.Visible = false;
                _viewport.Padding = Padding.Empty;

                Screen screen = Screen.FromControl(this);
                Rectangle full = screen.Bounds;
                MaximizedBounds = full;

                if (WindowState == FormWindowState.Maximized)
                {
                    WindowState = FormWindowState.Normal;
                }
                TopMost = true;
                Bounds = full;
                SetWindowPos(Handle, (IntPtr)(-1), full.X, full.Y, full.Width, full.Height, 0x0060);
                TopMost = false;
                SetWindowPos(Handle, (IntPtr)(-2), full.X, full.Y, full.Width, full.Height, 0x0053);
                PostJsonSafe("{\"type\":\"window-state\",\"maximized\":false,\"fullscreen\":true}");
            }
            else
            {
                TopMost = false;
                Rectangle work = Screen.FromControl(this).WorkingArea;
                MaximizedBounds = work;
                if (_previousWindowState == FormWindowState.Maximized)
                {
                    WindowState = FormWindowState.Normal;
                    WindowState = FormWindowState.Maximized;
                }
                else
                {
                    WindowState = FormWindowState.Normal;
                    Bounds = _previousBounds;
                }
                _titleBar.Visible = _titleBarWasVisible;
                UpdateViewportPadding();
                PostJsonSafe("{\"type\":\"window-state\",\"maximized\":" +
                    (WindowState == FormWindowState.Maximized ? "true" : "false") + ",\"fullscreen\":false}");
            }
        }

        private void OnTitleBarMouseDown(object sender, MouseEventArgs e)
        {
            if (e.Button != MouseButtons.Left || e.Clicks > 1)
            {
                return;
            }
            ReleaseCapture();
            SendMessage(Handle, 0x00A1, (IntPtr)2, IntPtr.Zero);
        }

        private void OnTitleBarDoubleClick(object sender, MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Left)
            {
                ToggleMaximize();
            }
        }

        private void ToggleMaximize()
        {
            if (_isFullScreen)
            {
                return;
            }
            if (WindowState == FormWindowState.Maximized)
            {
                WindowState = FormWindowState.Normal;
            }
            else
            {
                MaximizedBounds = Screen.FromControl(this).WorkingArea;
                WindowState = FormWindowState.Maximized;
            }
            UpdateMaximizeButton();
        }

        private void UpdateViewportPadding()
        {
            if (_viewport == null) return;
            if (_isFullScreen || WindowState == FormWindowState.Maximized)
            {
                _viewport.Padding = Padding.Empty;
            }
            else
            {
                _viewport.Padding = _viewportPadding;
            }
        }

        private void OnFormResize(object sender, EventArgs e)
        {
            UpdateMaximizeButton();
            UpdateViewportPadding();
            PostJsonSafe("{\"type\":\"window-state\",\"maximized\":" +
                (WindowState == FormWindowState.Maximized ? "true" : "false") +
                ",\"fullscreen\":" + (_isFullScreen ? "true" : "false") + "}");
        }

        private void OnFormMove(object sender, EventArgs e)
        {
            if (!_isFullScreen && WindowState == FormWindowState.Normal)
            {
                Screen screen = Screen.FromControl(this);
                if (MaximizedBounds != screen.WorkingArea)
                {
                    MaximizedBounds = screen.WorkingArea;
                }
            }
        }

        private void UpdateMaximizeButton()
        {
            bool maximized = WindowState == FormWindowState.Maximized;
            if (_maxButton.IsMaximized != maximized)
            {
                _maxButton.IsMaximized = maximized;
                _maxButton.Invalidate();
            }
        }

        private void LayoutTitleBar()
        {
            if (_titleBar == null || _titleLabel == null)
            {
                return;
            }

            int h = _titleBar.Height;
            int buttonWidth = ScalePx(46);
            _titleLabel.Bounds = new Rectangle(ScalePx(42), 0, Math.Max(60, _titleBar.Width - (buttonWidth * 3) - ScalePx(52)), h);
            _closeButton.Bounds = new Rectangle(_titleBar.Width - buttonWidth, 0, buttonWidth, h);
            _maxButton.Bounds = new Rectangle(_titleBar.Width - (buttonWidth * 2), 0, buttonWidth, h);
            _minButton.Bounds = new Rectangle(_titleBar.Width - (buttonWidth * 3), 0, buttonWidth, h);
        }

        private void OnTitleBarPaint(object sender, PaintEventArgs e)
        {
            if (_appIcon != null)
            {
                e.Graphics.DrawIcon(
                    _appIcon,
                    new Rectangle(ScalePx(14), (_titleBar.Height - ScalePx(18)) / 2, ScalePx(18), ScalePx(18)));
            }

            using (Pen pen = new Pen(Program.LineColor))
            {
                e.Graphics.DrawLine(pen, 0, _titleBar.Height - 1, _titleBar.Width, _titleBar.Height - 1);
            }
        }

        private void SetCurrentSession(ArchiveSession next)
        {
            ArchiveSession old;
            lock (_sessionLock)
            {
                old = _currentSession;
                _currentSession = next;
            }
            if (old != null && !ReferenceEquals(old, next))
            {
                Task.Run(delegate { old.Cleanup(); });
            }
        }

        private void CleanupCurrentSession()
        {
            ArchiveSession old;
            lock (_sessionLock)
            {
                old = _currentSession;
                _currentSession = null;
            }
            if (old != null)
            {
                old.Cleanup();
            }
        }

        private void PostJsonSafe(string json)
        {
            if (IsDisposed || Disposing)
            {
                return;
            }
            Action send = delegate
            {
                if (IsDisposed || Disposing || _webView == null || _webView.CoreWebView2 == null)
                {
                    return;
                }
                try
                {
                    _webView.CoreWebView2.PostWebMessageAsJson(json);
                }
                catch
                {
                }
            };
            // WebView2 olay isleyicisi icinden re-entrant cagriyi onlemek icin her zaman BeginInvoke ile sirala.
            if (IsHandleCreated)
            {
                try { BeginInvoke(send); } catch { }
            }
            else
            {
                send();
            }
        }

        private void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (IsDisposed || Disposing)
            {
                return;
            }

            string json;
            try
            {
                json = e.WebMessageAsJson;
            }
            catch
            {
                return;
            }

            string msgType = ArchiveHelper.JsonGetString(json, "type");
            if (msgType == "window-min")
            {
                WindowState = FormWindowState.Minimized;
                return;
            }
            if (msgType == "window-max")
            {
                ToggleMaximize();
                return;
            }
            if (msgType == "window-fullscreen")
            {
                SetFullScreen(!_isFullScreen);
                return;
            }
            if (msgType == "window-fullscreen-exit")
            {
                SetFullScreen(false);
                return;
            }
            if (msgType == "window-close")
            {
                Close();
                return;
            }
            if (msgType == "ready")
            {
                PostJsonSafe("{\"type\":\"window-state\",\"maximized\":" +
                    (WindowState == FormWindowState.Maximized ? "true" : "false") +
                    ",\"fullscreen\":" + (_isFullScreen ? "true" : "false") + "}");
                PostJsonSafe(LibraryStore.BuildLibraryJson());
                PostJsonSafe(FileAssocHelper.BuildStatusJson(null));
                if (!_initialDispatched && !string.IsNullOrEmpty(_initialFile) && File.Exists(_initialFile))
                {
                    _initialDispatched = true;
                    OpenArchiveFromPath(_initialFile);
                }
                return;
            }

            if (msgType == "open-path")
            {
                string targetPath = ArchiveHelper.JsonGetString(json, "path");
                if (string.IsNullOrEmpty(targetPath) || !File.Exists(targetPath))
                {
                    PostJsonSafe(ArchiveHelper.BuildErrorJson("host-error", null, "Dosya bulunamadı veya taşınmış."));
                    PostJsonSafe(LibraryStore.BuildLibraryJson());
                    return;
                }
                OpenArchiveFromPath(targetPath);
                return;
            }

            if (msgType == "library-progress")
            {
                string libId = ArchiveHelper.JsonGetString(json, "id");
                string path = ArchiveHelper.JsonGetString(json, "path");
                int page = (int)ArchiveHelper.JsonGetLong(json, "page");
                int pageCount = (int)ArchiveHelper.JsonGetLong(json, "pageCount");
                Task.Run(delegate { LibraryStore.UpdateProgress(libId, path, page, pageCount); });
                return;
            }

            if (msgType == "library-cover")
            {
                string libId = ArchiveHelper.JsonGetString(json, "id");
                string dataUrl = ArchiveHelper.JsonGetString(json, "dataUrl");
                Task.Run(delegate
                {
                    if (LibraryStore.SaveCover(libId, dataUrl))
                    {
                        PostJsonSafe(LibraryStore.BuildLibraryJson());
                    }
                });
                return;
            }

            if (msgType == "library-remove")
            {
                string libId = ArchiveHelper.JsonGetString(json, "id");
                LibraryStore.Remove(libId);
                PostJsonSafe(LibraryStore.BuildLibraryJson());
                return;
            }

            if (msgType == "register-assoc")
            {
                string err;
                FileAssocHelper.Register(out err);
                PostJsonSafe(FileAssocHelper.BuildStatusJson(err));
                return;
            }

            if (msgType == "open-archive")
            {
                string requestId = ArchiveHelper.JsonGetString(json, "requestId") ?? string.Empty;
                string name = ArchiveHelper.JsonGetString(json, "name");
                long size = ArchiveHelper.JsonGetLong(json, "size");
                long lastModified = ArchiveHelper.JsonGetLong(json, "lastModified");

                string diskPath = null;
                try
                {
                    IReadOnlyList<object> additional = e.AdditionalObjects;
                    if (additional != null)
                    {
                        for (int i = 0; i < additional.Count; i++)
                        {
                            CoreWebView2File hostFile = additional[i] as CoreWebView2File;
                            if (hostFile != null && !string.IsNullOrEmpty(hostFile.Path) && File.Exists(hostFile.Path))
                            {
                                diskPath = hostFile.Path;
                                break;
                            }
                        }
                    }
                }
                catch
                {
                }

                if (string.IsNullOrEmpty(diskPath))
                {
                    PostJsonSafe("{\"type\":\"archive-need-upload\",\"requestId\":\"" + ArchiveHelper.JsonEscape(requestId) + "\"}");
                    return;
                }

                Task.Run(delegate
                {
                    try
                    {
                        ArchiveSession session = ArchiveHelper.ExtractToSession(diskPath, name, size, lastModified, null);
                        SetCurrentSession(session);
                        LibraryEntry entry = LibraryStore.UpsertOpened(diskPath, session.Name, "rar", session.Size, session.LastModified);
                        NeighborPair neighbors = ArchiveHelper.GetNeighbors(diskPath);
                        PostJsonSafe(ArchiveHelper.BuildSessionJson("archive-opened", requestId, session, entry == null ? null : entry.Id, neighbors));
                        PostJsonSafe(LibraryStore.BuildLibraryJson());
                    }
                    catch (Exception ex)
                    {
                        PostJsonSafe(ArchiveHelper.BuildErrorJson("archive-error", requestId, ex.Message));
                    }
                });
                return;
            }

            if (msgType == "register-zip-meta")
            {
                string name = ArchiveHelper.JsonGetString(json, "name");
                long size = ArchiveHelper.JsonGetLong(json, "size");
                long lastModified = ArchiveHelper.JsonGetLong(json, "lastModified");
                string diskPath = null;
                try
                {
                    IReadOnlyList<object> additional = e.AdditionalObjects;
                    if (additional != null)
                    {
                        for (int i = 0; i < additional.Count; i++)
                        {
                            CoreWebView2File hostFile = additional[i] as CoreWebView2File;
                            if (hostFile != null && !string.IsNullOrEmpty(hostFile.Path) && File.Exists(hostFile.Path))
                            {
                                diskPath = hostFile.Path;
                                break;
                            }
                        }
                    }
                }
                catch
                {
                }
                if (!string.IsNullOrEmpty(diskPath))
                {
                    Task.Run(delegate
                    {
                        LibraryEntry entry = LibraryStore.UpsertOpened(diskPath, name, "zip", size, lastModified);
                        NeighborPair neighbors = ArchiveHelper.GetNeighbors(diskPath);
                        StringBuilder sb = new StringBuilder(256);
                        sb.Append("{\"type\":\"book-meta\",\"filePath\":\"").Append(ArchiveHelper.JsonEscape(diskPath)).Append('"');
                        if (entry != null) sb.Append(",\"libId\":\"").Append(ArchiveHelper.JsonEscape(entry.Id)).Append('"');
                        ArchiveHelper.AppendNeighborsJson(sb, neighbors);
                        sb.Append('}');
                        PostJsonSafe(sb.ToString());
                        PostJsonSafe(LibraryStore.BuildLibraryJson());
                    });
                }
                return;
            }

            if (msgType == "open-pdf")
            {
                string requestId = ArchiveHelper.JsonGetString(json, "requestId") ?? string.Empty;
                string name = ArchiveHelper.JsonGetString(json, "name");
                string diskPath = ExtractDiskPath(e.AdditionalObjects);
                if (string.IsNullOrEmpty(diskPath))
                {
                    PostJsonSafe(ArchiveHelper.BuildErrorJson("archive-error", requestId, "PDF dosya yolu alınamadı."));
                    return;
                }
                OpenPdfFromPath(diskPath, name, requestId, null);
                return;
            }

            if (msgType == "open-external-file")
            {
                string target = ArchiveHelper.JsonGetString(json, "path");
                if (!string.IsNullOrEmpty(target) && File.Exists(target))
                {
                    try { Process.Start(new ProcessStartInfo(target) { UseShellExecute = true }); } catch { }
                }
                return;
            }

            if (msgType == "cloud-init")
            {
                CloudConfig cfg = CloudConfigStore.Load();
                PostJsonSafe(CloudConfigStore.BuildPublicConfigJson(cfg));
                PostJsonSafe(CloudCacheStore.BuildStatusJson(cfg.CacheLimitMb));
                Task.Run(delegate { QueryTelegramStatusAsync(cfg); });
                return;
            }

            if (msgType == "cloud-save-config")
            {
                CloudConfig cfg = CloudConfigStore.Load();
                long apiId = ArchiveHelper.JsonGetLong(json, "apiId");
                string apiHash = ArchiveHelper.JsonGetString(json, "apiHash");
                long chatId = ArchiveHelper.JsonGetLong(json, "chatId");
                long topicId = ArchiveHelper.JsonGetLong(json, "topicId");
                long limitMb = ArchiveHelper.JsonGetLong(json, "cacheLimitMb");
                if (apiId > 0) cfg.ApiId = apiId;
                if (!string.IsNullOrEmpty(apiHash)) cfg.ApiHash = apiHash.Trim();
                if (chatId != 0) cfg.ChatId = chatId;
                if (topicId > 0) cfg.TopicId = (int)topicId;
                if (limitMb >= 128) cfg.CacheLimitMb = (int)limitMb;
                if (json.IndexOf("\"prefetchNext\"", StringComparison.Ordinal) >= 0)
                {
                    cfg.PrefetchNext = ArchiveHelper.JsonGetBool(json, "prefetchNext");
                }
                CloudConfigStore.Save(cfg);
                PostJsonSafe(CloudConfigStore.BuildPublicConfigJson(cfg));
                PostJsonSafe(CloudCacheStore.BuildStatusJson(cfg.CacheLimitMb));
                return;
            }

            if (msgType == "cloud-auth-send")
            {
                CloudConfig cfg = CloudConfigStore.Load();
                long apiId = ArchiveHelper.JsonGetLong(json, "apiId");
                string apiHash = ArchiveHelper.JsonGetString(json, "apiHash");
                string phone = ArchiveHelper.JsonGetString(json, "phone") ?? string.Empty;
                if (apiId > 0) cfg.ApiId = apiId;
                if (!string.IsNullOrEmpty(apiHash)) cfg.ApiHash = apiHash.Trim();
                CloudConfigStore.Save(cfg);
                PostJsonSafe(CloudConfigStore.BuildPublicConfigJson(cfg));
                Task.Run(delegate
                {
                    try
                    {
                        string req = "{\"cmd\":\"auth_send_code\",\"api_id\":" + cfg.ApiId.ToString(CultureInfo.InvariantCulture) +
                            ",\"api_hash\":\"" + ArchiveHelper.JsonEscape(cfg.ApiHash) +
                            "\",\"phone\":\"" + ArchiveHelper.JsonEscape(phone) + "\"}";
                        string res = GetTgWorker().CallAsync(req, 60000).Result;
                        PostJsonSafe("{\"type\":\"cloud-auth-result\",\"step\":\"send\",\"payload\":" + res + "}");
                    }
                    catch (Exception ex)
                    {
                        PostJsonSafe("{\"type\":\"cloud-auth-result\",\"step\":\"send\",\"payload\":{\"ok\":false,\"error\":\"" +
                            ArchiveHelper.JsonEscape(UnwrapMsg(ex)) + "\"}}");
                    }
                });
                return;
            }

            if (msgType == "cloud-auth-signin")
            {
                string phone = ArchiveHelper.JsonGetString(json, "phone") ?? string.Empty;
                string code = ArchiveHelper.JsonGetString(json, "code") ?? string.Empty;
                Task.Run(delegate
                {
                    try
                    {
                        string req = "{\"cmd\":\"auth_sign_in\",\"phone\":\"" + ArchiveHelper.JsonEscape(phone) +
                            "\",\"code\":\"" + ArchiveHelper.JsonEscape(code) + "\"}";
                        string res = GetTgWorker().CallAsync(req, 60000).Result;
                        PostJsonSafe("{\"type\":\"cloud-auth-result\",\"step\":\"signin\",\"payload\":" + res + "}");
                    }
                    catch (Exception ex)
                    {
                        PostJsonSafe("{\"type\":\"cloud-auth-result\",\"step\":\"signin\",\"payload\":{\"ok\":false,\"error\":\"" +
                            ArchiveHelper.JsonEscape(UnwrapMsg(ex)) + "\"}}");
                    }
                });
                return;
            }

            if (msgType == "cloud-auth-2fa")
            {
                string password = ArchiveHelper.JsonGetString(json, "password") ?? string.Empty;
                Task.Run(delegate
                {
                    try
                    {
                        string req = "{\"cmd\":\"auth_2fa\",\"password\":\"" + ArchiveHelper.JsonEscape(password) + "\"}";
                        string res = GetTgWorker().CallAsync(req, 60000).Result;
                        PostJsonSafe("{\"type\":\"cloud-auth-result\",\"step\":\"2fa\",\"payload\":" + res + "}");
                    }
                    catch (Exception ex)
                    {
                        PostJsonSafe("{\"type\":\"cloud-auth-result\",\"step\":\"2fa\",\"payload\":{\"ok\":false,\"error\":\"" +
                            ArchiveHelper.JsonEscape(UnwrapMsg(ex)) + "\"}}");
                    }
                });
                return;
            }

            if (msgType == "cloud-auth-logout")
            {
                Task.Run(delegate
                {
                    try
                    {
                        string res = GetTgWorker().CallAsync("{\"cmd\":\"logout\"}", 30000).Result;
                        PostJsonSafe("{\"type\":\"cloud-auth-result\",\"step\":\"logout\",\"payload\":" + res + "}");
                    }
                    catch (Exception ex)
                    {
                        PostJsonSafe("{\"type\":\"cloud-auth-result\",\"step\":\"logout\",\"payload\":{\"ok\":false,\"error\":\"" +
                            ArchiveHelper.JsonEscape(UnwrapMsg(ex)) + "\"}}");
                    }
                });
                return;
            }

            if (msgType == "cloud-sync")
            {
                CloudConfig cfg = CloudConfigStore.Load();
                Task.Run(delegate
                {
                    try
                    {
                        string req = "{\"cmd\":\"sync_catalog\"" +
                            ",\"api_id\":" + cfg.ApiId.ToString(CultureInfo.InvariantCulture) +
                            ",\"api_hash\":\"" + ArchiveHelper.JsonEscape(cfg.ApiHash) + "\"" +
                            ",\"chat_id\":" + cfg.ChatId.ToString(CultureInfo.InvariantCulture) +
                            ",\"topic_id\":" + cfg.TopicId.ToString(CultureInfo.InvariantCulture) +
                            ",\"covers_last_msg_id\":" + cfg.CoversLastMsgId.ToString(CultureInfo.InvariantCulture) +
                            ",\"catalog_dest\":\"" + ArchiveHelper.JsonEscape(CloudPaths.CatalogPath) + "\"" +
                            ",\"covers_dir\":\"" + ArchiveHelper.JsonEscape(CloudPaths.CoversDir) + "\"}";
                        string res = GetTgWorker().CallAsync(req, 600000).Result;
                        long covMsgId = ArchiveHelper.JsonGetLong(res, "covers_msg_id");
                        if (covMsgId > 0 && covMsgId != cfg.CoversLastMsgId)
                        {
                            cfg.CoversLastMsgId = covMsgId;
                            CloudConfigStore.Save(cfg);
                        }
                        PostJsonSafe(CloudConfigStore.BuildPublicConfigJson(cfg));
                        PostJsonSafe("{\"type\":\"cloud-sync-done\",\"payload\":" + res + "}");
                    }
                    catch (Exception ex)
                    {
                        PostJsonSafe("{\"type\":\"cloud-sync-done\",\"payload\":{\"ok\":false,\"error\":\"" +
                            ArchiveHelper.JsonEscape(UnwrapMsg(ex)) + "\"}}");
                    }
                });
                return;
            }

            if (msgType == "cloud-import-local")
            {
                string mode = ArchiveHelper.JsonGetString(json, "mode") ?? "catalog";
                HandleLocalCloudImport(mode);
                return;
            }

            if (msgType == "cloud-open-item" || msgType == "cloud-prefetch-item")
            {
                bool prefetch = msgType == "cloud-prefetch-item";
                string itemId = ArchiveHelper.JsonGetString(json, "itemId") ?? string.Empty;
                string name = ArchiveHelper.JsonGetString(json, "name") ?? (itemId + ".cbz");
                string ext = ArchiveHelper.JsonGetString(json, "ext") ?? "cbz";
                long chatId = ArchiveHelper.JsonGetLong(json, "chatId");
                long messageId = ArchiveHelper.JsonGetLong(json, "messageId");
                bool pinAfter = ArchiveHelper.JsonGetBool(json, "pin");
                CloudConfig cfg = CloudConfigStore.Load();
                if (chatId == 0) chatId = cfg.ChatId;

                if (!CloudPaths.IsSafeId(itemId))
                {
                    if (!prefetch) PostJsonSafe(ArchiveHelper.BuildErrorJson("host-error", null, "Geçersiz katalog öğesi."));
                    return;
                }

                string cached = CloudCacheStore.GetCachedPath(itemId);
                if (!string.IsNullOrEmpty(cached))
                {
                    if (pinAfter) CloudCacheStore.SetPinned(itemId, true, cfg.CacheLimitMb);
                    PostJsonSafe(CloudCacheStore.BuildStatusJson(cfg.CacheLimitMb));
                    if (!prefetch) OpenCloudFile(cached, itemId, name, ext);
                    return;
                }

                string targetPath = CloudCacheStore.GetTargetPath(itemId, ext);
                Task.Run(delegate
                {
                    try
                    {
                        string req = "{\"cmd\":\"download\"" +
                            ",\"api_id\":" + cfg.ApiId.ToString(CultureInfo.InvariantCulture) +
                            ",\"api_hash\":\"" + ArchiveHelper.JsonEscape(cfg.ApiHash) + "\"" +
                            ",\"item_id\":\"" + ArchiveHelper.JsonEscape(itemId) + "\"" +
                            ",\"chat_id\":" + chatId.ToString(CultureInfo.InvariantCulture) +
                            ",\"message_id\":" + messageId.ToString(CultureInfo.InvariantCulture) +
                            ",\"dest_path\":\"" + ArchiveHelper.JsonEscape(targetPath) + "\"" +
                            ",\"prefetch\":" + (prefetch ? "true" : "false") + "}";
                        string res = GetTgWorker().CallAsync(req, 1800000).Result;
                        bool ok = ArchiveHelper.JsonGetBool(res, "ok");
                        if (!ok)
                        {
                            if (!prefetch)
                            {
                                string err = ArchiveHelper.JsonGetString(res, "error") ?? "İndirme başarısız.";
                                PostJsonSafe("{\"type\":\"cloud-download-done\",\"itemId\":\"" + ArchiveHelper.JsonEscape(itemId) +
                                    "\",\"ok\":false,\"error\":\"" + ArchiveHelper.JsonEscape(err) + "\"}");
                            }
                            return;
                        }
                        CloudCacheStore.RegisterCached(itemId, targetPath, pinAfter ? (bool?)true : null, cfg.CacheLimitMb);
                        PostJsonSafe(CloudCacheStore.BuildStatusJson(cfg.CacheLimitMb));
                        PostJsonSafe("{\"type\":\"cloud-download-done\",\"itemId\":\"" + ArchiveHelper.JsonEscape(itemId) +
                            "\",\"ok\":true,\"prefetch\":" + (prefetch ? "true" : "false") + "}");
                        if (!prefetch && !pinAfter)
                        {
                            OpenCloudFile(targetPath, itemId, name, ext);
                        }
                    }
                    catch (Exception ex)
                    {
                        if (!prefetch)
                        {
                            PostJsonSafe("{\"type\":\"cloud-download-done\",\"itemId\":\"" + ArchiveHelper.JsonEscape(itemId) +
                                "\",\"ok\":false,\"error\":\"" + ArchiveHelper.JsonEscape(UnwrapMsg(ex)) + "\"}");
                        }
                    }
                });
                return;
            }

            if (msgType == "cloud-cancel-download")
            {
                string itemId = ArchiveHelper.JsonGetString(json, "itemId") ?? string.Empty;
                Task.Run(delegate
                {
                    try
                    {
                        GetTgWorker().CallAsync("{\"cmd\":\"cancel\",\"item_id\":\"" + ArchiveHelper.JsonEscape(itemId) + "\"}", 10000).Wait();
                    }
                    catch { }
                });
                return;
            }

            if (msgType == "cloud-pin-item")
            {
                string itemId = ArchiveHelper.JsonGetString(json, "itemId") ?? string.Empty;
                bool pinned = ArchiveHelper.JsonGetBool(json, "pinned");
                CloudConfig cfg = CloudConfigStore.Load();
                CloudCacheStore.SetPinned(itemId, pinned, cfg.CacheLimitMb);
                PostJsonSafe(CloudCacheStore.BuildStatusJson(cfg.CacheLimitMb));
                return;
            }

            if (msgType == "cloud-clear-cache")
            {
                CloudConfig cfg = CloudConfigStore.Load();
                CloudCacheStore.EvictAllUnpinned();
                PostJsonSafe(CloudCacheStore.BuildStatusJson(cfg.CacheLimitMb));
                return;
            }

            if (msgType == "cloud-fetch-thumb")
            {
                string itemId = ArchiveHelper.JsonGetString(json, "itemId") ?? string.Empty;
                long chatId = ArchiveHelper.JsonGetLong(json, "chatId");
                long messageId = ArchiveHelper.JsonGetLong(json, "messageId");
                if (!CloudPaths.IsSafeId(itemId) || messageId <= 0) return;
                if (CloudPaths.FindCoverFile(itemId) != null) return;
                CloudConfig cfg = CloudConfigStore.Load();
                if (chatId == 0) chatId = cfg.ChatId;
                string dest = Path.Combine(CloudPaths.CoversDir, itemId + ".jpg");
                Task.Run(delegate
                {
                    try
                    {
                        string req = "{\"cmd\":\"fetch_thumb\"" +
                            ",\"api_id\":" + cfg.ApiId.ToString(CultureInfo.InvariantCulture) +
                            ",\"api_hash\":\"" + ArchiveHelper.JsonEscape(cfg.ApiHash) + "\"" +
                            ",\"item_id\":\"" + ArchiveHelper.JsonEscape(itemId) + "\"" +
                            ",\"chat_id\":" + chatId.ToString(CultureInfo.InvariantCulture) +
                            ",\"message_id\":" + messageId.ToString(CultureInfo.InvariantCulture) +
                            ",\"dest_path\":\"" + ArchiveHelper.JsonEscape(dest) + "\"}";
                        string res = GetTgWorker().CallAsync(req, 25000).Result;
                        if (ArchiveHelper.JsonGetBool(res, "ok"))
                        {
                            PostJsonSafe("{\"type\":\"cloud-thumb-ready\",\"itemId\":\"" + ArchiveHelper.JsonEscape(itemId) + "\"}");
                        }
                    }
                    catch { }
                });
            }
        }

        private static string ExtractDiskPath(IReadOnlyList<object> additional)
        {
            if (additional == null) return null;
            try
            {
                for (int i = 0; i < additional.Count; i++)
                {
                    CoreWebView2File hostFile = additional[i] as CoreWebView2File;
                    if (hostFile != null && !string.IsNullOrEmpty(hostFile.Path) && File.Exists(hostFile.Path))
                    {
                        return hostFile.Path;
                    }
                }
            }
            catch { }
            return null;
        }

        private static string UnwrapMsg(Exception ex)
        {
            AggregateException agg = ex as AggregateException;
            if (agg != null && agg.InnerExceptions.Count > 0) return agg.InnerExceptions[0].Message;
            return ex == null ? "Bilinmeyen hata." : ex.Message;
        }

        private JsonRpcWorker GetTgWorker()
        {
            lock (_workerLock)
            {
                if (_tgWorker == null)
                {
                    _tgWorker = new JsonRpcWorker("tg_bridge.py", CloudPaths.BaseDir, delegate(string evJson)
                    {
                        PostJsonSafe("{\"type\":\"cloud-event\",\"payload\":" + evJson + "}");
                    });
                }
                return _tgWorker;
            }
        }

        private JsonRpcWorker GetPdfWorker()
        {
            lock (_workerLock)
            {
                if (_pdfWorker == null)
                {
                    _pdfWorker = new JsonRpcWorker("pdf_worker.py", null, null);
                }
                return _pdfWorker;
            }
        }

        private void QueryTelegramStatusAsync(CloudConfig cfg)
        {
            try
            {
                string req = "{\"cmd\":\"status\",\"api_id\":" + cfg.ApiId.ToString(CultureInfo.InvariantCulture) +
                    ",\"api_hash\":\"" + ArchiveHelper.JsonEscape(cfg.ApiHash) + "\"}";
                string res = GetTgWorker().CallAsync(req, 20000).Result;
                PostJsonSafe("{\"type\":\"cloud-tg-status\",\"payload\":" + res + "}");
            }
            catch (Exception ex)
            {
                PostJsonSafe("{\"type\":\"cloud-tg-status\",\"payload\":{\"ok\":false,\"logged_in\":false,\"error\":\"" +
                    ArchiveHelper.JsonEscape(UnwrapMsg(ex)) + "\"}}");
            }
        }

        private void HandleLocalCloudImport(string mode)
        {
            if (mode == "catalog")
            {
                using (OpenFileDialog dlg = new OpenFileDialog())
                {
                    dlg.Title = "catalog.json seç";
                    dlg.Filter = "Katalog (*.json)|*.json|Tüm dosyalar (*.*)|*.*";
                    if (dlg.ShowDialog(this) != DialogResult.OK) return;
                    try
                    {
                        Directory.CreateDirectory(CloudPaths.BaseDir);
                        File.Copy(dlg.FileName, CloudPaths.CatalogPath, true);
                        CloudConfig cfg = CloudConfigStore.Load();
                        PostJsonSafe(CloudConfigStore.BuildPublicConfigJson(cfg));
                        PostJsonSafe("{\"type\":\"cloud-sync-done\",\"payload\":{\"ok\":true,\"localImport\":true,\"message\":\"catalog.json içe aktarıldı.\"}}");
                    }
                    catch (Exception ex)
                    {
                        PostJsonSafe(ArchiveHelper.BuildErrorJson("host-error", null, ex.Message));
                    }
                }
                return;
            }

            if (mode == "covers-zip")
            {
                using (OpenFileDialog dlg = new OpenFileDialog())
                {
                    dlg.Title = "covers.zip seç";
                    dlg.Filter = "ZIP Arşivi (*.zip)|*.zip";
                    if (dlg.ShowDialog(this) != DialogResult.OK) return;
                    string zipFile = dlg.FileName;
                    Task.Run(delegate
                    {
                        try
                        {
                            Directory.CreateDirectory(CloudPaths.CoversDir);
                            int count = 0;
                            using (ZipArchive za = ZipFile.OpenRead(zipFile))
                            {
                                for (int i = 0; i < za.Entries.Count; i++)
                                {
                                    ZipArchiveEntry entry = za.Entries[i];
                                    string name = Path.GetFileName(entry.FullName.Replace('\\', '/'));
                                    if (string.IsNullOrEmpty(name)) continue;
                                    string ext = (Path.GetExtension(name) ?? string.Empty).ToLowerInvariant();
                                    if (ext != ".webp" && ext != ".jpg" && ext != ".jpeg" && ext != ".png") continue;
                                    entry.ExtractToFile(Path.Combine(CloudPaths.CoversDir, name), true);
                                    count++;
                                }
                            }
                            PostJsonSafe("{\"type\":\"cloud-sync-done\",\"payload\":{\"ok\":true,\"localImport\":true,\"covers_synced\":true,\"covers_count\":" +
                                count.ToString(CultureInfo.InvariantCulture) + "}}");
                        }
                        catch (Exception ex)
                        {
                            PostJsonSafe(ArchiveHelper.BuildErrorJson("host-error", null, ex.Message));
                        }
                    });
                }
                return;
            }

            if (mode == "covers-dir")
            {
                using (FolderBrowserDialog dlg = new FolderBrowserDialog())
                {
                    dlg.Description = "Kapak görsellerinin bulunduğu covers klasörünü seçin";
                    if (dlg.ShowDialog(this) != DialogResult.OK) return;
                    string srcDir = dlg.SelectedPath;
                    Task.Run(delegate
                    {
                        try
                        {
                            Directory.CreateDirectory(CloudPaths.CoversDir);
                            string[] files = Directory.GetFiles(srcDir);
                            int count = 0;
                            for (int i = 0; i < files.Length; i++)
                            {
                                string ext = (Path.GetExtension(files[i]) ?? string.Empty).ToLowerInvariant();
                                if (ext != ".webp" && ext != ".jpg" && ext != ".jpeg" && ext != ".png") continue;
                                File.Copy(files[i], Path.Combine(CloudPaths.CoversDir, Path.GetFileName(files[i])), true);
                                count++;
                            }
                            PostJsonSafe("{\"type\":\"cloud-sync-done\",\"payload\":{\"ok\":true,\"localImport\":true,\"covers_synced\":true,\"covers_count\":" +
                                count.ToString(CultureInfo.InvariantCulture) + "}}");
                        }
                        catch (Exception ex)
                        {
                            PostJsonSafe(ArchiveHelper.BuildErrorJson("host-error", null, ex.Message));
                        }
                    });
                }
            }
        }

        private void OpenCloudFile(string filePath, string cloudId, string displayName, string ext)
        {
            OpenArchiveFromPath(filePath, cloudId, displayName);
        }

        private void OpenPdfFromPath(string fullPath, string displayName, string requestId, string cloudId)
        {
            Task.Run(delegate
            {
                try
                {
                    string sessionId = Guid.NewGuid().ToString("N");
                    string rootDir = Path.Combine(Path.GetTempPath(), "Kare", "sessions", sessionId);
                    string pagesDir = Path.Combine(rootDir, "pages");
                    Directory.CreateDirectory(pagesDir);

                    string req = "{\"cmd\":\"open\",\"path\":\"" + ArchiveHelper.JsonEscape(fullPath) +
                        "\",\"out_dir\":\"" + ArchiveHelper.JsonEscape(pagesDir) + "\"}";
                    string res = GetPdfWorker().CallAsync(req, 60000).Result;
                    if (!ArchiveHelper.JsonGetBool(res, "ok"))
                    {
                        string err = ArchiveHelper.JsonGetString(res, "error") ?? "PDF açılamadı.";
                        try { if (Directory.Exists(rootDir)) Directory.Delete(rootDir, true); } catch { }
                        PostJsonSafe(ArchiveHelper.BuildErrorJson(string.IsNullOrEmpty(requestId) ? "host-error" : "archive-error", requestId, err));
                        return;
                    }

                    int pageCount = (int)ArchiveHelper.JsonGetLong(res, "page_count");
                    if (pageCount <= 0)
                    {
                        try { if (Directory.Exists(rootDir)) Directory.Delete(rootDir, true); } catch { }
                        PostJsonSafe(ArchiveHelper.BuildErrorJson(string.IsNullOrEmpty(requestId) ? "host-error" : "archive-error", requestId, "PDF içinde sayfa bulunamadı."));
                        return;
                    }

                    FileInfo info = new FileInfo(fullPath);
                    long lm = ArchiveHelper.ToUnixTimeMs(info.LastWriteTimeUtc);
                    string finalName = !string.IsNullOrEmpty(displayName) ? displayName : info.Name;

                    ArchiveSession session = new ArchiveSession();
                    session.Id = sessionId;
                    session.RootDir = rootDir;
                    session.SourcePath = fullPath;
                    session.Name = finalName;
                    session.Size = info.Length;
                    session.LastModified = lm;
                    session.Kind = "pdf";
                    session.Pages = new List<ArchivePage>(pageCount);
                    for (int i = 0; i < pageCount; i++)
                    {
                        ArchivePage p = new ArchivePage();
                        p.Index = i;
                        p.RelativePath = string.Format(CultureInfo.InvariantCulture, "Sayfa {0:D4}", i + 1);
                        p.Mime = "image/webp";
                        session.Pages.Add(p);
                    }

                    lock (_sessionLock)
                    {
                        _pdfSessionId = sessionId;
                        _pdfRootDir = rootDir;
                    }
                    SetCurrentSession(session);

                    string libId = null;
                    NeighborPair neighbors = null;
                    if (string.IsNullOrEmpty(cloudId))
                    {
                        LibraryEntry entry = LibraryStore.UpsertOpened(fullPath, finalName, "pdf", info.Length, lm);
                        libId = entry == null ? null : entry.Id;
                        neighbors = ArchiveHelper.GetNeighbors(fullPath);
                        PostJsonSafe(LibraryStore.BuildLibraryJson());
                    }

                    string msgType = string.IsNullOrEmpty(requestId) ? "open-host-book" : "archive-opened";
                    string jsonOut = ArchiveHelper.BuildSessionJson(msgType, requestId, session, libId, neighbors);
                    if (!string.IsNullOrEmpty(cloudId))
                    {
                        jsonOut = jsonOut.Substring(0, jsonOut.Length - 1) + ",\"cloudId\":\"" + ArchiveHelper.JsonEscape(cloudId) + "\"}";
                    }
                    PostJsonSafe(jsonOut);
                }
                catch (Exception ex)
                {
                    PostJsonSafe(ArchiveHelper.BuildErrorJson(string.IsNullOrEmpty(requestId) ? "host-error" : "archive-error", requestId, UnwrapMsg(ex)));
                }
            });
        }

        private void OpenArchiveFromPath(string filePath)
        {
            OpenArchiveFromPath(filePath, null, null);
        }

        private void OpenArchiveFromPath(string filePath, string cloudId, string displayName)
        {
            string fullPath;
            try { fullPath = Path.GetFullPath(filePath); }
            catch { fullPath = filePath; }

            string format = ArchiveHelper.DetectFormat(fullPath);
            if (format == "pdf")
            {
                OpenPdfFromPath(fullPath, displayName, null, cloudId);
                return;
            }

            bool isEpub = format == "epub";
            if (format == "zip" || isEpub)
            {
                FileInfo info = new FileInfo(fullPath);
                long lm = ArchiveHelper.ToUnixTimeMs(info.LastWriteTimeUtc);
                string token = Guid.NewGuid().ToString("N");
                lock (_sessionLock)
                {
                    _activeZipToken = token;
                    _activeZipPath = fullPath;
                }
                string finalName = !string.IsNullOrEmpty(displayName) ? displayName : info.Name;
                LibraryEntry entry = null;
                NeighborPair neighbors = null;
                if (string.IsNullOrEmpty(cloudId))
                {
                    entry = LibraryStore.UpsertOpened(fullPath, finalName, isEpub ? "epub" : "zip", info.Length, lm);
                    neighbors = ArchiveHelper.GetNeighbors(fullPath);
                }
                StringBuilder sb = new StringBuilder(360);
                sb.Append("{\"type\":\"open-initial-zip\",\"token\":\"").Append(ArchiveHelper.JsonEscape(token)).Append('"');
                sb.Append(",\"name\":\"").Append(ArchiveHelper.JsonEscape(finalName)).Append('"');
                sb.Append(",\"filePath\":\"").Append(ArchiveHelper.JsonEscape(fullPath)).Append('"');
                if (isEpub) sb.Append(",\"isEpub\":true");
                if (!string.IsNullOrEmpty(cloudId)) sb.Append(",\"cloudId\":\"").Append(ArchiveHelper.JsonEscape(cloudId)).Append('"');
                if (entry != null) sb.Append(",\"libId\":\"").Append(ArchiveHelper.JsonEscape(entry.Id)).Append('"');
                sb.Append(",\"size\":").Append(info.Length.ToString(CultureInfo.InvariantCulture));
                sb.Append(",\"lastModified\":").Append(lm.ToString(CultureInfo.InvariantCulture));
                ArchiveHelper.AppendNeighborsJson(sb, neighbors);
                sb.Append('}');
                PostJsonSafe(sb.ToString());
                if (string.IsNullOrEmpty(cloudId)) PostJsonSafe(LibraryStore.BuildLibraryJson());
                return;
            }

            if (format == "rar")
            {
                Task.Run(delegate
                {
                    try
                    {
                        string finalName = !string.IsNullOrEmpty(displayName) ? displayName : Path.GetFileName(fullPath);
                        ArchiveSession session = ArchiveHelper.ExtractToSession(fullPath, finalName, 0, 0, null);
                        SetCurrentSession(session);
                        LibraryEntry entry = null;
                        NeighborPair neighbors = null;
                        if (string.IsNullOrEmpty(cloudId))
                        {
                            entry = LibraryStore.UpsertOpened(fullPath, session.Name, "rar", session.Size, session.LastModified);
                            neighbors = ArchiveHelper.GetNeighbors(fullPath);
                        }
                        string jsonOut = ArchiveHelper.BuildSessionJson("open-host-book", null, session, entry == null ? null : entry.Id, neighbors);
                        if (!string.IsNullOrEmpty(cloudId))
                        {
                            jsonOut = jsonOut.Substring(0, jsonOut.Length - 1) + ",\"cloudId\":\"" + ArchiveHelper.JsonEscape(cloudId) + "\"}";
                        }
                        PostJsonSafe(jsonOut);
                        if (string.IsNullOrEmpty(cloudId)) PostJsonSafe(LibraryStore.BuildLibraryJson());
                    }
                    catch (Exception ex)
                    {
                        PostJsonSafe(ArchiveHelper.BuildErrorJson("host-error", null, ex.Message));
                    }
                });
                return;
            }

            PostJsonSafe(ArchiveHelper.BuildErrorJson("host-error", null, "Desteklenmeyen dosya biçimi."));
        }

        private void OnWebResourceRequested(object sender, CoreWebView2WebResourceRequestedEventArgs e)
        {
            if (IsDisposed || Disposing || _webView == null || _webView.CoreWebView2 == null)
            {
                return;
            }

            CoreWebView2 core = _webView.CoreWebView2;
            Uri uri;
            if (!Uri.TryCreate(e.Request.Uri, UriKind.Absolute, out uri))
            {
                return;
            }
            if (!string.Equals(uri.Host, ArchiveHost, StringComparison.OrdinalIgnoreCase))
            {
                return;
            }

            if (string.Equals(e.Request.Method, "OPTIONS", StringComparison.OrdinalIgnoreCase))
            {
                e.Response = core.Environment.CreateWebResourceResponse(
                    Stream.Null,
                    204,
                    "No Content",
                    "Access-Control-Allow-Origin: " + AppOrigin + "\r\n" +
                    "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n" +
                    "Access-Control-Allow-Headers: Content-Type\r\n" +
                    "Access-Control-Max-Age: 86400\r\n" +
                    "Cache-Control: no-store");
                return;
            }

            string path = uri.AbsolutePath;
            if (path.StartsWith("/__cbr/page/", StringComparison.OrdinalIgnoreCase))
            {
                string rest = path.Substring("/__cbr/page/".Length);
                int slash = rest.IndexOf('/');
                if (slash <= 0 || slash >= rest.Length - 1)
                {
                    e.Response = CreateTextResponse(core, 400, "Bad Request", "text/plain", "invalid page path");
                    return;
                }
                string sid = Uri.UnescapeDataString(rest.Substring(0, slash));
                int pageIndex;
                if (!int.TryParse(rest.Substring(slash + 1), NumberStyles.Integer, CultureInfo.InvariantCulture, out pageIndex) || pageIndex < 0)
                {
                    e.Response = CreateTextResponse(core, 400, "Bad Request", "text/plain", "invalid page index");
                    return;
                }

                ArchivePage page = null;
                lock (_sessionLock)
                {
                    if (_currentSession != null && string.Equals(_currentSession.Id, sid, StringComparison.Ordinal) &&
                        _currentSession.Pages != null && pageIndex < _currentSession.Pages.Count)
                    {
                        page = _currentSession.Pages[pageIndex];
                    }
                }

                if (page == null || !File.Exists(page.FullPath))
                {
                    e.Response = CreateTextResponse(core, 404, "Not Found", "text/plain", "page not found");
                    return;
                }

                try
                {
                    byte[] bytes = File.ReadAllBytes(page.FullPath);
                    MemoryStream ms = new MemoryStream(bytes, false);
                    e.Response = core.Environment.CreateWebResourceResponse(
                        ms,
                        200,
                        "OK",
                        "Access-Control-Allow-Origin: " + AppOrigin + "\r\n" +
                        "Content-Type: " + page.Mime + "\r\n" +
                        "Cache-Control: no-store");
                }
                catch
                {
                    e.Response = CreateTextResponse(core, 500, "Internal Server Error", "text/plain", "read error");
                }
                return;
            }

            if (path.StartsWith("/__pdf/page/", StringComparison.OrdinalIgnoreCase))
            {
                string rest = path.Substring("/__pdf/page/".Length);
                int slash = rest.IndexOf('/');
                int pageIndex;
                if (slash <= 0 || slash >= rest.Length - 1 ||
                    !int.TryParse(rest.Substring(slash + 1), NumberStyles.Integer, CultureInfo.InvariantCulture, out pageIndex) || pageIndex < 0)
                {
                    e.Response = CreateTextResponse(core, 400, "Bad Request", "text/plain", "invalid pdf page");
                    return;
                }
                string sid = Uri.UnescapeDataString(rest.Substring(0, slash));
                bool valid;
                lock (_sessionLock) { valid = string.Equals(_pdfSessionId, sid, StringComparison.Ordinal); }
                if (!valid)
                {
                    e.Response = CreateTextResponse(core, 404, "Not Found", "text/plain", "pdf session closed");
                    return;
                }

                CoreWebView2Deferral deferral = e.GetDeferral();
                Task.Run(delegate
                {
                    byte[] imgBytes = null;
                    string mime = "image/webp";
                    try
                    {
                        string req = "{\"cmd\":\"render\",\"index\":" + pageIndex.ToString(CultureInfo.InvariantCulture) + ",\"width\":1650}";
                        string res = GetPdfWorker().CallAsync(req, 30000).Result;
                        if (ArchiveHelper.JsonGetBool(res, "ok"))
                        {
                            string imgPath = ArchiveHelper.JsonGetString(res, "path");
                            mime = ArchiveHelper.JsonGetString(res, "mime") ?? "image/webp";
                            if (!string.IsNullOrEmpty(imgPath) && File.Exists(imgPath))
                            {
                                imgBytes = File.ReadAllBytes(imgPath);
                            }
                        }
                    }
                    catch { }

                    Action complete = delegate
                    {
                        try
                        {
                            if (!IsDisposed && !Disposing && _webView != null && _webView.CoreWebView2 != null)
                            {
                                if (imgBytes != null)
                                {
                                    MemoryStream ms = new MemoryStream(imgBytes, false);
                                    e.Response = _webView.CoreWebView2.Environment.CreateWebResourceResponse(
                                        ms, 200, "OK",
                                        "Access-Control-Allow-Origin: " + AppOrigin + "\r\nContent-Type: " + mime + "\r\nCache-Control: no-store");
                                }
                                else
                                {
                                    e.Response = CreateTextResponse(_webView.CoreWebView2, 500, "Internal Server Error", "text/plain", "render failed");
                                }
                            }
                        }
                        finally { try { deferral.Complete(); } catch { } }
                    };
                    if (InvokeRequired) { try { BeginInvoke(complete); } catch { try { deferral.Complete(); } catch { } } }
                    else complete();
                });
                return;
            }

            if (string.Equals(path, "/__cloud/catalog", StringComparison.OrdinalIgnoreCase))
            {
                if (!File.Exists(CloudPaths.CatalogPath))
                {
                    e.Response = CreateTextResponse(core, 404, "Not Found", "application/json; charset=utf-8", "{\"error\":\"catalog not found\"}");
                    return;
                }
                try
                {
                    byte[] bytes = File.ReadAllBytes(CloudPaths.CatalogPath);
                    MemoryStream ms = new MemoryStream(bytes, false);
                    e.Response = core.Environment.CreateWebResourceResponse(
                        ms, 200, "OK",
                        "Access-Control-Allow-Origin: " + AppOrigin + "\r\nContent-Type: application/json; charset=utf-8\r\nCache-Control: no-store");
                }
                catch
                {
                    e.Response = CreateTextResponse(core, 500, "Internal Server Error", "text/plain", "read error");
                }
                return;
            }

            if (path.StartsWith("/__cloud/cover/", StringComparison.OrdinalIgnoreCase))
            {
                string id = Uri.UnescapeDataString(path.Substring("/__cloud/cover/".Length));
                int dot = id.LastIndexOf('.');
                if (dot > 0) id = id.Substring(0, dot);
                string coverPath = CloudPaths.FindCoverFile(id);
                if (coverPath == null || !File.Exists(coverPath))
                {
                    e.Response = CreateTextResponse(core, 404, "Not Found", "text/plain", "cover not found");
                    return;
                }
                try
                {
                    byte[] bytes = File.ReadAllBytes(coverPath);
                    MemoryStream ms = new MemoryStream(bytes, false);
                    e.Response = core.Environment.CreateWebResourceResponse(
                        ms, 200, "OK",
                        "Access-Control-Allow-Origin: " + AppOrigin + "\r\nContent-Type: " + CloudPaths.GetMime(coverPath) + "\r\nCache-Control: max-age=86400");
                }
                catch
                {
                    e.Response = CreateTextResponse(core, 500, "Internal Server Error", "text/plain", "read error");
                }
                return;
            }

            if (path.StartsWith("/__lib/cover/", StringComparison.OrdinalIgnoreCase))
            {
                string id = Uri.UnescapeDataString(path.Substring("/__lib/cover/".Length));
                string coverPath = LibraryStore.GetCoverFile(id);
                if (coverPath == null || !File.Exists(coverPath))
                {
                    e.Response = CreateTextResponse(core, 404, "Not Found", "text/plain", "cover not found");
                    return;
                }
                try
                {
                    byte[] bytes = File.ReadAllBytes(coverPath);
                    MemoryStream ms = new MemoryStream(bytes, false);
                    e.Response = core.Environment.CreateWebResourceResponse(
                        ms,
                        200,
                        "OK",
                        "Access-Control-Allow-Origin: " + AppOrigin + "\r\n" +
                        "Content-Type: " + LibraryStore.GetCoverMime(coverPath) + "\r\n" +
                        "Cache-Control: no-store");
                }
                catch
                {
                    e.Response = CreateTextResponse(core, 500, "Internal Server Error", "text/plain", "read error");
                }
                return;
            }

            if (path.StartsWith("/__cbr/zip/", StringComparison.OrdinalIgnoreCase))
            {
                string token = Uri.UnescapeDataString(path.Substring("/__cbr/zip/".Length));
                string zipPath = null;
                lock (_sessionLock)
                {
                    if (!string.IsNullOrEmpty(_activeZipToken) &&
                        string.Equals(_activeZipToken, token, StringComparison.Ordinal))
                    {
                        zipPath = _activeZipPath;
                    }
                }
                if (string.IsNullOrEmpty(zipPath) || !File.Exists(zipPath))
                {
                    e.Response = CreateTextResponse(core, 404, "Not Found", "text/plain", "zip not found");
                    return;
                }
                try
                {
                    byte[] bytes = File.ReadAllBytes(zipPath);
                    MemoryStream ms = new MemoryStream(bytes, false);
                    e.Response = core.Environment.CreateWebResourceResponse(
                        ms,
                        200,
                        "OK",
                        "Access-Control-Allow-Origin: " + AppOrigin + "\r\n" +
                        "Content-Type: application/octet-stream\r\n" +
                        "Cache-Control: no-store");
                }
                catch
                {
                    e.Response = CreateTextResponse(core, 500, "Internal Server Error", "text/plain", "read error");
                }
                return;
            }

            if (string.Equals(path, "/__cbr/initial", StringComparison.OrdinalIgnoreCase))
            {
                if (string.IsNullOrEmpty(_initialFile) || !File.Exists(_initialFile))
                {
                    e.Response = CreateTextResponse(core, 404, "Not Found", "text/plain", "no initial file");
                    return;
                }
                try
                {
                    byte[] bytes = File.ReadAllBytes(_initialFile);
                    MemoryStream ms = new MemoryStream(bytes, false);
                    e.Response = core.Environment.CreateWebResourceResponse(
                        ms,
                        200,
                        "OK",
                        "Access-Control-Allow-Origin: " + AppOrigin + "\r\n" +
                        "Content-Type: application/octet-stream\r\n" +
                        "Cache-Control: no-store");
                }
                catch
                {
                    e.Response = CreateTextResponse(core, 500, "Internal Server Error", "text/plain", "read error");
                }
                return;
            }

            if (string.Equals(path, "/__cbr/upload", StringComparison.OrdinalIgnoreCase))
            {
                string name = ParseQueryParam(uri.Query, "name") ?? "archive.cbr";
                long size = ParseQueryLong(uri.Query, "size");
                long lm = ParseQueryLong(uri.Query, "lm");

                string tempSessionDir = Path.Combine(Path.GetTempPath(), "Kare", "sessions", Guid.NewGuid().ToString("N"));
                string tempArchive = Path.Combine(tempSessionDir, "input.cbr");

                try
                {
                    Directory.CreateDirectory(tempSessionDir);
                    Stream content = e.Request.Content;
                    if (content == null)
                    {
                        throw new InvalidOperationException("Arşiv verisi alınamadı.");
                    }
                    using (FileStream fs = File.Create(tempArchive))
                    {
                        content.CopyTo(fs);
                    }
                }
                catch (Exception ex)
                {
                    try { if (Directory.Exists(tempSessionDir)) Directory.Delete(tempSessionDir, true); } catch { }
                    e.Response = CreateTextResponse(
                        core,
                        500,
                        "Internal Server Error",
                        "application/json; charset=utf-8",
                        ArchiveHelper.BuildErrorJson("archive-error", null, ex.Message));
                    return;
                }

                CoreWebView2Deferral deferral = e.GetDeferral();
                Task.Run(delegate
                {
                    string respJson;
                    int statusCode;
                    string reason;
                    try
                    {
                        ArchiveSession session = ArchiveHelper.ExtractToSession(tempArchive, name, size, lm, tempSessionDir);
                        try { if (File.Exists(tempArchive)) File.Delete(tempArchive); } catch { }
                        SetCurrentSession(session);
                        respJson = ArchiveHelper.BuildSessionJson("archive-opened", null, session, null, null);
                        statusCode = 200;
                        reason = "OK";
                    }
                    catch (Exception ex)
                    {
                        try { if (Directory.Exists(tempSessionDir)) Directory.Delete(tempSessionDir, true); } catch { }
                        respJson = ArchiveHelper.BuildErrorJson("archive-error", null, ex.Message);
                        statusCode = 422;
                        reason = "Unprocessable Entity";
                    }

                    Action complete = delegate
                    {
                        try
                        {
                            if (!IsDisposed && !Disposing && _webView != null && _webView.CoreWebView2 != null)
                            {
                                e.Response = CreateTextResponse(
                                    _webView.CoreWebView2,
                                    statusCode,
                                    reason,
                                    "application/json; charset=utf-8",
                                    respJson);
                            }
                        }
                        finally
                        {
                            try { deferral.Complete(); } catch { }
                        }
                    };
                    if (InvokeRequired)
                    {
                        try { BeginInvoke(complete); } catch { try { deferral.Complete(); } catch { } }
                    }
                    else
                    {
                        complete();
                    }
                });
            }
        }

        private static CoreWebView2WebResourceResponse CreateTextResponse(
            CoreWebView2 core, int status, string reason, string contentType, string body)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(body ?? string.Empty);
            MemoryStream ms = new MemoryStream(bytes, false);
            return core.Environment.CreateWebResourceResponse(
                ms,
                status,
                reason,
                "Access-Control-Allow-Origin: " + AppOrigin + "\r\n" +
                "Content-Type: " + contentType + "\r\n" +
                "Cache-Control: no-store");
        }

        private static string ParseQueryParam(string query, string key)
        {
            if (string.IsNullOrEmpty(query) || string.IsNullOrEmpty(key)) return null;
            string trimmed = query.StartsWith("?") ? query.Substring(1) : query;
            string[] parts = trimmed.Split('&');
            for (int i = 0; i < parts.Length; i++)
            {
                string part = parts[i];
                int eq = part.IndexOf('=');
                if (eq <= 0) continue;
                string k = Uri.UnescapeDataString(part.Substring(0, eq).Replace('+', ' '));
                if (string.Equals(k, key, StringComparison.OrdinalIgnoreCase))
                {
                    return Uri.UnescapeDataString(part.Substring(eq + 1).Replace('+', ' '));
                }
            }
            return null;
        }

        private static long ParseQueryLong(string query, string key)
        {
            string val = ParseQueryParam(query, key);
            long parsed;
            return !string.IsNullOrEmpty(val) &&
                long.TryParse(val, NumberStyles.Integer, CultureInfo.InvariantCulture, out parsed)
                ? parsed
                : 0;
        }

        private void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (_webView != null)
            {
                _webView.AllowExternalDrop = false;
            }
            lock (_workerLock)
            {
                if (_tgWorker != null) { try { _tgWorker.Dispose(); } catch { } _tgWorker = null; }
                if (_pdfWorker != null) { try { _pdfWorker.Dispose(); } catch { } _pdfWorker = null; }
            }
            CleanupCurrentSession();
        }

        private static void OpenExternal(string url)
        {
            if (string.IsNullOrEmpty(url))
            {
                return;
            }

            Uri uri;
            if (!Uri.TryCreate(url, UriKind.Absolute, out uri))
            {
                return;
            }
            if (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps)
            {
                return;
            }

            try
            {
                Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
            }
            catch
            {
            }
        }

        private void ShowRuntimeMissing()
        {
            ShowFatal(
                "WebView2 çalışma zamanı gerekli",
                "Kare, sayfaları göstermek için Microsoft Edge WebView2 motorunu kullanır ve bu bileşen " +
                "bu bilgisayarda bulunamadı.\r\n\r\n" +
                "Windows 10 ve 11'de genellikle Microsoft Edge ile birlikte gelir. Aşağıdaki düğmeyle " +
                "ücretsiz olarak yükleyebilir, ardından Kare'yi yeniden açabilirsiniz.",
                "WebView2'yi indir",
                RuntimeDownloadUrl);
        }

        private void ShowFatal(string title, string message, string buttonText, string buttonUrl)
        {
            if (IsDisposed || _fatalPanel != null)
            {
                return;
            }

            _webView.Visible = false;
            _titleBar.Visible = true;

            Panel panel = new Panel();
            panel.Dock = DockStyle.Fill;
            panel.BackColor = Program.BackgroundColor;

            TableLayoutPanel box = new TableLayoutPanel();
            box.ColumnCount = 1;
            box.RowCount = 3;
            box.AutoSize = true;
            box.AutoSizeMode = AutoSizeMode.GrowAndShrink;
            box.BackColor = Program.BackgroundColor;

            Label heading = new Label();
            heading.Text = title;
            heading.Font = new Font("Segoe UI Semibold", 17f);
            heading.ForeColor = Program.TextColor;
            heading.AutoSize = true;
            heading.Margin = new Padding(0, 0, 0, 14);
            box.Controls.Add(heading, 0, 0);

            Label body = new Label();
            body.Text = message;
            body.Font = new Font("Segoe UI", 10.5f);
            body.ForeColor = Program.MutedColor;
            body.AutoSize = true;
            body.Margin = new Padding(0);
            body.MaximumSize = new Size(ScalePx(680), 0);
            box.Controls.Add(body, 0, 1);

            if (!string.IsNullOrEmpty(buttonText))
            {
                Button button = new Button();
                button.Text = buttonText;
                button.AutoSize = true;
                button.FlatStyle = FlatStyle.Flat;
                button.FlatAppearance.BorderColor = Color.FromArgb(90, 68, 30);
                button.FlatAppearance.MouseOverBackColor = Color.FromArgb(48, 40, 26);
                button.ForeColor = Program.AccentColor;
                button.BackColor = Color.FromArgb(28, 34, 43);
                button.Font = new Font("Segoe UI", 10f);
                button.Padding = new Padding(16, 7, 16, 7);
                button.Margin = new Padding(0, 22, 0, 0);
                if (!string.IsNullOrEmpty(buttonUrl))
                {
                    button.Click += delegate { OpenExternal(buttonUrl); };
                }
                box.Controls.Add(button, 0, 2);
            }

            panel.Controls.Add(box);
            Controls.Add(panel);
            panel.BringToFront();
            _titleBar.BringToFront();
            _fatalPanel = panel;

            EventHandler layout = delegate
            {
                int maxWidth = Math.Min(ScalePx(720), Math.Max(ScalePx(260), panel.ClientSize.Width - ScalePx(96)));
                box.MaximumSize = new Size(maxWidth, 0);
                box.PerformLayout();
                box.Location = new Point(
                    Math.Max(ScalePx(32), (panel.ClientSize.Width - box.Width) / 2),
                    Math.Max(ScalePx(32), (panel.ClientSize.Height - box.Height) / 2));
            };
            panel.Resize += layout;
            layout(null, EventArgs.Empty);
        }

        private static int ScalePx(int value)
        {
            using (Graphics g = Graphics.FromHwnd(IntPtr.Zero))
            {
                return (int)Math.Round(value * g.DpiX / 96.0);
            }
        }

        [DllImport("user32.dll")]
        private static extern bool ReleaseCapture();

        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int x, int y, int cx, int cy, uint flags);
    }
}

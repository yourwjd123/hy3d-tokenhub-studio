// Compile as an x64 Windows GUI application against .NET Framework 4.5+.
using Microsoft.Win32;
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

static class Launcher
{
    const string Title = "在线 3D 工作台";
    const string Url = "http://127.0.0.1:8765/";
    const string Helper = "Hy3D.Update.exe";
    const string ParentId = "HY3D_LAUNCHER_PID";
    const string PythonUrl = "https://www.python.org/ftp/python/3.13.17/python-3.13.17-amd64.exe";
    // https://www.python.org/downloads/release/python-31317/
    const string PythonHash = "5da012101ba2e17113a9a1cd901e9ce1441086f2b7ecb5de06ec94163899a190";
    static Label Status;

    static void ShowStatus(string text)
    {
        if (Status != null) Status.Invoke(new Action(() => Status.Text = text));
    }

    static DialogResult Notice(string message, bool confirm = false)
    {
        if (Status == null) return DialogResult.No;
        return (DialogResult)Status.Invoke(new Func<DialogResult>(() => MessageBox.Show(
            Status.FindForm(), message, Title, confirm ? MessageBoxButtons.YesNo : MessageBoxButtons.OK,
            confirm ? MessageBoxIcon.Question : MessageBoxIcon.Warning)));
    }

    static ProcessStartInfo Hidden(string exe, string args)
    {
        return new ProcessStartInfo(exe, args) {
            UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden,
            WorkingDirectory = AppDomain.CurrentDomain.BaseDirectory
        };
    }

    static int Run(string exe, string args, int timeoutSeconds = 30)
    {
        using (var child = Process.Start(Hidden(exe, args))) {
            if (!child.WaitForExit(timeoutSeconds * 1000)) {
                child.Kill();
                throw new TimeoutException("运行 " + Path.GetFileName(exe) + " 超时，请重试。");
            }
            return child.ExitCode;
        }
    }

    static bool Supported(string python)
    {
        if (!File.Exists(python) || !File.Exists(Path.Combine(Path.GetDirectoryName(python), "pythonw.exe")))
            return false;
        try {
            return Run(python, "-I -c \"import sys,struct,venv; sys.exit(not ((3,9)<=sys.version_info<(4,) and struct.calcsize('P')==8))\"") == 0;
        }
        catch (System.ComponentModel.Win32Exception) { return false; }
    }

    static string FindPython()
    {
        // Check registered Python installations even when python.exe isn't on PATH.
        foreach (var hive in new[] { Registry.CurrentUser, Registry.LocalMachine }) {
            using (var core = hive.OpenSubKey(@"SOFTWARE\Python\PythonCore")) {
                if (core == null) continue;
                foreach (string version in core.GetSubKeyNames().OrderByDescending(v => v)) {
                    using (var key = core.OpenSubKey(version + @"\InstallPath")) {
                        var dir = key == null ? null : key.GetValue("") as string;
                        if (String.IsNullOrEmpty(dir)) continue;
                        var python = Path.Combine(dir, "python.exe");
                        if (Supported(python)) return python;
                    }
                }
            }
        }
        foreach (var entry in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';')) {
            string dir = entry.Trim().Trim('"');
            if (!Path.IsPathRooted(dir) || dir.IndexOf(@"\WindowsApps", StringComparison.OrdinalIgnoreCase) >= 0)
                continue;
            string python = Path.Combine(dir, "python.exe");
            if (Supported(python)) return python;
        }
        return null;
    }

    static string InstallPython()
    {
        string installer = Path.Combine(Path.GetTempPath(), "Hy3D-" + Guid.NewGuid().ToString("N") + ".exe");
        try {
            ShowStatus("正在从 python.org 下载 Python 3.13.17 x64…");
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            using (var client = new WebClient()) client.DownloadFile(PythonUrl, installer);
            ShowStatus("正在验证 Python 安装包…");
            using (var sha = SHA256.Create())
            using (var file = File.OpenRead(installer)) {
                if (!BitConverter.ToString(sha.ComputeHash(file)).Replace("-", "")
                        .Equals(PythonHash, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Python 安装包校验失败。");
            }
            var shell = Hidden(Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"),
                "-NoProfile -NonInteractive -Command \"$s = Get-AuthenticodeSignature -LiteralPath $env:HY3D_INSTALLER; " +
                "if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch 'CN=Python Software Foundation') {exit 1}\"");
            shell.EnvironmentVariables["HY3D_INSTALLER"] = installer;
            using (var verify = Process.Start(shell)) {
                if (!verify.WaitForExit(60000) || verify.ExitCode != 0)
                    throw new InvalidDataException("无法验证 Python 软件基金会的数字签名。");
            }
            ShowStatus("正在为当前 Windows 用户安装 Python…");
            int code = Run(installer, "/quiet InstallAllUsers=0 Include_launcher=0 InstallLauncherAllUsers=0 " +
                "AssociateFiles=0 PrependPath=0 Shortcuts=0 Include_doc=0 Include_test=0 Include_tcltk=0 Include_pip=1", 600);
            var python = FindPython();
            if (python == null || (code != 0 && code != 3010))
                throw new IOException("Python 安装失败，请手动安装 64 位 Python 3.9 或更高版本后重试。");
            return python;
        } finally {
            File.Delete(installer);
        }
    }

    static string EnvironmentPython()
    {
        string env = ".venv";
        string python = Path.GetFullPath(Path.Combine(env, @"Scripts\python.exe"));
        if (Supported(python)) return python;
        // Leave an older 32-bit or unusable environment untouched.
        if (Directory.Exists(env)) {
            env = ".venv-win64";
            python = Path.GetFullPath(Path.Combine(env, @"Scripts\python.exe"));
            if (Supported(python)) return python;
        }
        var system = FindPython();
        if (system == null) {
            if (Notice("未找到 64 位 Python 3.9 或更高版本。是否从 python.org 下载 Python 3.13.17（约 29 MB）并为当前用户安装？不会修改 PATH。", true) != DialogResult.Yes)
                return null;
            system = InstallPython();
        }
        ShowStatus("正在创建工作台专用的 Python 环境…");
        if (Run(system, "-I -m venv " + env, 180) != 0 || !Supported(python))
            throw new IOException("无法创建工作台环境，请将压缩包完整解压到可写目录后重试。");
        return python;
    }

    static bool Pending()
    {
        return File.Exists(@".update\pending.zip") || File.Exists(@".update\transaction.json");
    }

    static bool Listening()
    {
        return IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners()
            .Any(p => p.Port == 8765 && (p.Address.Equals(IPAddress.Loopback) || p.Address.Equals(IPAddress.Any)));
    }

    static bool IsStudio()
    {
        var request = (HttpWebRequest)WebRequest.Create(Url + "api/version");
        request.Proxy = null;
        request.AllowAutoRedirect = false;
        request.ReadWriteTimeout = request.Timeout = 1500;
        try {
            using (var response = (HttpWebResponse)request.GetResponse())
            using (var reader = new StreamReader(response.GetResponseStream())) {
                char[] buffer = new char[4096];
                return response.StatusCode == HttpStatusCode.OK &&
                    new string(buffer, 0, reader.ReadBlock(buffer, 0, buffer.Length)).Contains("hy3d-tokenhub-studio");
            }
        } catch (WebException) { return false; }
    }

    static void Start(string[] args, bool helper)
    {
        string options = "";
        bool browser = true;
        for (int i = 0; i < args.Length; i++) {
            Uri proxy;
            if (args[i] == "--no-browser") browser = false;
            else if (args[i] == "--proxy" && ++i < args.Length &&
                     Uri.TryCreate(args[i], UriKind.Absolute, out proxy) && proxy.Scheme == "http" &&
                     proxy.UserInfo == "" && proxy.Host != "")
                options = " --proxy " + proxy.GetLeftPart(UriPartial.Authority);
            else throw new ArgumentException("启动参数示例：Hy3D.exe --proxy http://127.0.0.1:7890");
        }
        if (Listening()) {
            if (!IsStudio())
                throw new IOException("端口 8765 已被占用。请先退出旧版工作台或占用该端口的程序，再重新启动。");
            if (browser) Process.Start(Url);
            return;
        }

        // Windows locks running executables. Use a temporary copy so the updater
        // can atomically replace Hy3D.exe and its other files in one transaction.
        if (!helper && Pending()) {
            File.Copy(Application.ExecutablePath, Helper, true);
            var next = Hidden(Path.GetFullPath(Helper), options + (browser ? "" : " --no-browser"));
            next.EnvironmentVariables[ParentId] = Process.GetCurrentProcess().Id.ToString();
            Process.Start(next).Dispose();
            return;
        }
        var python = EnvironmentPython();
        if (python == null) { Environment.ExitCode = 1; return; }
        if (helper && Pending()) {
            ShowStatus("正在验证并应用工作台更新…");
            int result = Run(python, "-I apply_update.py", 120);
            if (result > 1 || result < 0 || File.Exists(@".update\transaction.json"))
                throw new IOException("未能完成更新或恢复。请保留 .update 文件夹，关闭占用文件的程序并重试。");
            if (result == 1) Notice("更新未能完成，将继续使用原版本。");
        }
        string check = "-I -c \"import qcloud_cos\"";
        string marker = Path.Combine(Path.GetDirectoryName(python), "..", "hy3d-requirements.txt");
        string requirements = File.ReadAllText("requirements.txt");
        if (!File.Exists(marker) || File.ReadAllText(marker) != requirements || Run(python, check) != 0) {
            ShowStatus("正在下载并安装腾讯 COS 依赖…");
            try {
                if (Run(python, "-I -m pip install --disable-pip-version-check --no-input --retries 1 -r requirements.txt", 300) == 0 &&
                    Run(python, check) == 0) File.WriteAllText(marker, requirements);
                else Notice("腾讯 COS 依赖安装失败。本地多视图上传暂不可用，其他功能仍可使用。请检查网络后重新启动。");
            } catch (TimeoutException) { Notice("腾讯 COS 依赖下载超时。请检查网络后重新启动。"); }
        }

        ShowStatus("正在启动本地服务…");
        var pythonw = Path.Combine(Path.GetDirectoryName(python), "pythonw.exe");
        using (var server = Process.Start(Hidden(pythonw, "-I serve.py --no-browser" + options))) {
            for (int i = 0; i < 100 && !server.WaitForExit(100); i++) {
                if (Listening() && IsStudio()) {
                    if (browser) Process.Start(Url);
                    return;
                }
            }
        }
        throw new IOException("本地服务未能启动。请确认文件完整且端口 8765 空闲，然后重试。");
    }

    [STAThread]
    static void Main(string[] args)
    {
        Directory.SetCurrentDirectory(AppDomain.CurrentDomain.BaseDirectory);
        bool helper = Path.GetFileName(Application.ExecutablePath).Equals(Helper, StringComparison.OrdinalIgnoreCase);
        using (var mutex = new Mutex(false, @"Local\Hy3DTokenHubStudio8765")) {
            try {
                if (!mutex.WaitOne(helper ? 15000 : 0)) return;
            } catch (AbandonedMutexException) { /* Previous startup was interrupted. */ }
            try {
                int pid;
                if (helper && Int32.TryParse(Environment.GetEnvironmentVariable(ParentId), out pid)) {
                    try {
                        using (var parent = Process.GetProcessById(pid))
                            if (!parent.WaitForExit(10000)) throw new IOException("启动器尚未退出，请稍后重试。");
                    } catch (ArgumentException) { /* Already exited. */ }
                }
                if (!helper) {
                    try { File.Delete(Helper); }
                    catch (IOException) { }
                    catch (UnauthorizedAccessException) { }
                }
                if (args.Contains("--no-browser")) {
                    Start(args, helper);
                    return;
                }
                Application.EnableVisualStyles();
                Status = new Label {
                    Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter,
                    Text = "正在启动工作台…"
                };
                using (var window = new Form {
                    Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath), Text = Title, StartPosition = FormStartPosition.CenterScreen,
                    ClientSize = new Size(390, 84), ControlBox = false,
                    FormBorderStyle = FormBorderStyle.FixedDialog
                }) {
                    window.Controls.Add(Status);
                    window.Controls.Add(new ProgressBar { Dock = DockStyle.Bottom, Height = 8, Style = ProgressBarStyle.Marquee });
                    window.Shown += async delegate {
                        try { await Task.Run(() => Start(args, helper)); }
                        catch (Exception e) { MessageBox.Show(window, e.Message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error); }
                        window.Close();
                    };
                    Application.Run(window);
                }
            } catch (Exception e) {
                Environment.ExitCode = 1;
                if (!args.Contains("--no-browser")) MessageBox.Show(e.Message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            finally { mutex.ReleaseMutex(); }
        }
    }
}

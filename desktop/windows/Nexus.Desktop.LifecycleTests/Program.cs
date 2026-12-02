// Native lifecycle acceptance: no mock of Windows Jobs, inherited pipes or process termination.
using System.Diagnostics;
using System.Globalization;
using System.Reflection;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using Nexus.Desktop.Localization;
using Nexus.Desktop.Sidecar;
using Nexus.Desktop.Update;

static ProcessStartInfo Self(params string[] args)
{
    string executable = Environment.ProcessPath!;
    var arguments = new List<string>();
    if (Path.GetFileNameWithoutExtension(executable).Equals("dotnet", StringComparison.OrdinalIgnoreCase))
        arguments.Add(Assembly.GetExecutingAssembly().Location);
    arguments.AddRange(args);
    return new ProcessStartInfo(executable, string.Join(" ", arguments.Select(arg => "\"" + arg + "\"")))
    {
        UseShellExecute = false,
        WorkingDirectory = Environment.CurrentDirectory,
    };
}

static async Task<int> WaitForPid(string file)
{
    using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
    while (true)
    {
        if (File.Exists(file) && int.TryParse(await File.ReadAllTextAsync(file), out int pid)) return pid;
        await Task.Delay(25, timeout.Token);
    }
}

static async Task ExpectExited(Process process)
{
    using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
    await process.WaitForExitAsync(timeout.Token);
}

// Process termination precedes asynchronous Winsock endpoint cleanup. Require the
// exact port to become reusable within a bounded budget, while process exit is
// checked separately; a single immediate bind can race kernel cleanup.
static async Task ExpectPortReleased(int port)
{
    var elapsed = Stopwatch.StartNew();
    while (true)
    {
        using var listener = new TcpListener(IPAddress.Loopback, port);
        try
        {
            listener.Start();
            Console.WriteLine($"Port {port} reusable after {elapsed.ElapsedMilliseconds}ms");
            return;
        }
        catch (SocketException error) when (error.SocketErrorCode == SocketError.AddressAlreadyInUse && elapsed.Elapsed < TimeSpan.FromSeconds(5))
        {
            await Task.Delay(25);
        }
    }
}

if (args.Length == 0 || args[0] == "identity-only")
{
    string oldExecutable = Path.Combine(Path.GetTempPath(), "old package", "nexus-server.exe");
    string stateRoot = Path.Combine(Path.GetTempPath(), "nexus state");
    var receipt = new SidecarProcessRecord(123, oldExecutable, 456, stateRoot);
    if (!receipt.Matches(123, 456, oldExecutable, stateRoot)) throw new Exception("Original process identity should survive repackaging");
    if (receipt.Matches(124, 456, oldExecutable, stateRoot) ||
        receipt.Matches(123, 457, oldExecutable, stateRoot) ||
        receipt.Matches(123, 456, oldExecutable + ".other", stateRoot) ||
        receipt.Matches(123, 456, oldExecutable, stateRoot + ".other") ||
        new SidecarProcessRecord(123, oldExecutable).Matches(123, 456, oldExecutable, stateRoot))
        throw new Exception("PID reuse, different paths/roots and legacy identities must not authorize termination");
    string recordDirectory = Path.Combine(Path.GetTempPath(), "nexus-record-" + Guid.NewGuid());
    Directory.CreateDirectory(recordDirectory);
    try
    {
        string recordPath = Path.Combine(recordDirectory, "pid.json");
        receipt.WriteAtomic(recordPath);
        Directory.CreateDirectory(recordPath + ".tmp");
        try { (receipt with { Pid = 124 }).WriteAtomic(recordPath); throw new Exception("Blocked staging path accepted"); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
        if (System.Text.Json.JsonSerializer.Deserialize<SidecarProcessRecord>(File.ReadAllText(recordPath)) != receipt)
            throw new Exception("Failed staging replaced the durable identity");
        Directory.Delete(recordPath + ".tmp");
        File.WriteAllText(recordPath + ".tmp", "{partial");
        var replacement = receipt with { Pid = 125 };
        replacement.WriteAtomic(recordPath);
        if (System.Text.Json.JsonSerializer.Deserialize<SidecarProcessRecord>(File.ReadAllText(recordPath)) != replacement || File.Exists(recordPath + ".tmp"))
            throw new Exception("Atomic identity replacement did not recover stale staging");
    }
    finally { Directory.Delete(recordDirectory, recursive: true); }
    Console.WriteLine("PASS recovery identity and atomic persistence (platform-neutral)");

    static void AssertLocalization()
    {
        if (DesktopLocale.Parse("en") != DesktopLanguage.En ||
            DesktopLocale.Parse("en-US") != DesktopLanguage.En ||
            DesktopLocale.Parse("EN_gb") != DesktopLanguage.En ||
            DesktopLocale.Parse("zh") != DesktopLanguage.Zh ||
            DesktopLocale.Parse("zh-CN") != DesktopLanguage.Zh ||
            DesktopLocale.Parse("zh_TW") != DesktopLanguage.Zh ||
            DesktopLocale.Parse("") is not null ||
            DesktopLocale.Parse("fr-FR") is not null)
        {
            throw new Exception("DesktopLocale.Parse failed to normalize locale values");
        }

        if (DesktopLocale.ResolveInitial("en", new CultureInfo("zh-CN")) != DesktopLanguage.En ||
            DesktopLocale.ResolveInitial("zh", new CultureInfo("en-US")) != DesktopLanguage.Zh ||
            DesktopLocale.ResolveInitial(null, new CultureInfo("zh-CN")) != DesktopLanguage.Zh ||
            DesktopLocale.ResolveInitial(null, new CultureInfo("en-US")) != DesktopLanguage.En ||
            DesktopLocale.ResolveInitial(null, new CultureInfo("ja-JP")) != DesktopLanguage.En)
        {
            throw new Exception("DesktopLocale.ResolveInitial failed persisted/system fallback rules");
        }

        var observedChanges = new List<DesktopLanguage>();
        Action<DesktopLanguage> handler = language => observedChanges.Add(language);
        DesktopLocale.Changed += handler;
        try
        {
            DesktopLocale.Set(DesktopLanguage.Zh);
            observedChanges.Clear();
            string? persisted = null;
            if (!DesktopLocale.ApplyFromWeb("en-US", code => persisted = code) ||
                DesktopLocale.Current != DesktopLanguage.En ||
                persisted != "en" ||
                observedChanges.Count != 1 ||
                observedChanges[0] != DesktopLanguage.En)
            {
                throw new Exception("DesktopLocale.ApplyFromWeb did not switch to English and notify");
            }
            if (DesktopLocale.ApplyFromWeb("en", code => persisted = code) || observedChanges.Count != 1)
            {
                throw new Exception("DesktopLocale.ApplyFromWeb should not fire duplicate change events");
            }
            if (DesktopLocale.ApplyFromWeb("invalid", _ => throw new Exception("Invalid locale must not persist")))
            {
                throw new Exception("DesktopLocale.ApplyFromWeb accepted an invalid locale");
            }
            if (!DesktopLocale.ApplyFromWeb("zh-CN", code => persisted = code) ||
                DesktopLocale.Current != DesktopLanguage.Zh ||
                persisted != "zh" ||
                observedChanges.Count != 2 ||
                observedChanges[1] != DesktopLanguage.Zh)
            {
                throw new Exception("DesktopLocale.ApplyFromWeb did not switch back to Chinese");
            }
        }
        finally
        {
            DesktopLocale.Changed -= handler;
        }

        static bool ContainsCjk(string text) => text.Any(ch => ch is >= '\u4E00' and <= '\u9FFF');

        (string Name, Func<DesktopLanguage, string> Lookup)[] catalog =
        [
            ("WindowMenu", l => DesktopStrings.WindowMenu(l)),
            ("ApplicationMenu", l => DesktopStrings.ApplicationMenu(l)),
            ("Back", l => DesktopStrings.Back(l)),
            ("Forward", l => DesktopStrings.Forward(l)),
            ("Minimize", l => DesktopStrings.Minimize(l)),
            ("Maximize", l => DesktopStrings.Maximize(l)),
            ("Restore", l => DesktopStrings.Restore(l)),
            ("Close", l => DesktopStrings.Close(l)),
            ("FileMenuHeader", l => DesktopStrings.FileMenuHeader(l)),
            ("FileMenuName", l => DesktopStrings.FileMenuName(l)),
            ("EditMenuHeader", l => DesktopStrings.EditMenuHeader(l)),
            ("EditMenuName", l => DesktopStrings.EditMenuName(l)),
            ("ViewMenuHeader", l => DesktopStrings.ViewMenuHeader(l)),
            ("ViewMenuName", l => DesktopStrings.ViewMenuName(l)),
            ("HelpMenuHeader", l => DesktopStrings.HelpMenuHeader(l)),
            ("HelpMenuName", l => DesktopStrings.HelpMenuName(l)),
            ("CloseWindow", l => DesktopStrings.CloseWindow(l)),
            ("ExitNexus", l => DesktopStrings.ExitNexus(l)),
            ("Undo", l => DesktopStrings.Undo(l)),
            ("Redo", l => DesktopStrings.Redo(l)),
            ("Cut", l => DesktopStrings.Cut(l)),
            ("Copy", l => DesktopStrings.Copy(l)),
            ("Paste", l => DesktopStrings.Paste(l)),
            ("SelectAll", l => DesktopStrings.SelectAll(l)),
            ("Reload", l => DesktopStrings.Reload(l)),
            ("ClearCacheAndReload", l => DesktopStrings.ClearCacheAndReload(l)),
            ("CheckForUpdates", l => DesktopStrings.CheckForUpdates(l)),
            ("AboutNexus", l => DesktopStrings.AboutNexus(l)),
            ("Ok", l => DesktopStrings.Ok(l)),
            ("Cancel", l => DesktopStrings.Cancel(l)),
            ("Exit", l => DesktopStrings.Exit(l)),
            ("Details", l => DesktopStrings.Details(l)),
            ("CloseNexusTitle", l => DesktopStrings.CloseNexusTitle(l)),
            ("CloseNexusMessage", l => DesktopStrings.CloseNexusMessage(l)),
            ("MinimizeToTray", l => DesktopStrings.MinimizeToTray(l)),
            ("AboutMessage", l => DesktopStrings.AboutMessage("1.0.0", "42", l)),
            ("TrayOpenNexus", l => DesktopStrings.TrayOpenNexus(l)),
            ("TrayReloadWindow", l => DesktopStrings.TrayReloadWindow(l)),
            ("TrayClearWebCache", l => DesktopStrings.TrayClearWebCache(l)),
            ("TrayRunningTooltip", l => DesktopStrings.TrayRunningTooltip(l)),
            ("VersionDisplay", l => DesktopStrings.VersionDisplay("1.0.0", "42", l)),
            ("UpdateUpToDateTitle", l => DesktopStrings.UpdateUpToDateTitle(l)),
            ("UpdateAvailableTitle", l => DesktopStrings.UpdateAvailableTitle("1.0.0", l)),
            ("UpdateReadyMessage", l => DesktopStrings.UpdateReadyMessage(l)),
            ("UpdateCheckFailureMessage", l => DesktopStrings.UpdateCheckFailureMessage(l)),
            ("UpdateReadyTitle", l => DesktopStrings.UpdateReadyTitle("1.0.0", l)),
            ("DownloadUpdateWindowTitle", l => DesktopStrings.DownloadUpdateWindowTitle(l)),
            ("StartupFailureTitle", l => DesktopStrings.StartupFailureTitle(l)),
            ("StartupFailureMessage", l => DesktopStrings.StartupFailureMessage(true, l)),
            ("BridgeFailureMessage", l => DesktopStrings.BridgeFailureMessage("app.export_logs", l)),
        ];

        foreach ((string name, Func<DesktopLanguage, string> lookup) in catalog)
        {
            string zh = lookup(DesktopLanguage.Zh);
            string en = lookup(DesktopLanguage.En);
            if (string.IsNullOrWhiteSpace(zh) || string.IsNullOrWhiteSpace(en))
            {
                throw new Exception($"DesktopStrings.{name} returned empty copy");
            }
            if (ContainsCjk(en))
            {
                throw new Exception($"DesktopStrings.{name} English copy contains CJK characters: {en}");
            }
            if (string.Equals(zh, en, StringComparison.Ordinal))
            {
                throw new Exception($"DesktopStrings.{name} Chinese and English copy are identical: {en}");
            }
        }
    }

    AssertLocalization();
    Console.WriteLine("PASS desktop localization catalog and locale sync (platform-neutral)");

    DateTimeOffset now = DateTimeOffset.FromUnixTimeSeconds(1_800_000_000);
    if (DesktopUpdateSchedule.NextCheck(now, 0) != now.AddHours(4) ||
        DesktopUpdateSchedule.NextCheck(now, 1) != now.AddMinutes(2) ||
        DesktopUpdateSchedule.NextCheck(now, 99) != now.AddHours(1))
        throw new Exception("Update checks must wait 4h after success and back off after failures");
    if (!DesktopUpdateSchedule.ShouldPromptAutomatically("0.3.0", null, null, now) ||
        !DesktopUpdateSchedule.ShouldPromptAutomatically("0.3.1", "0.3.0", now, now) ||
        DesktopUpdateSchedule.ShouldPromptAutomatically("0.3.0", "0.3.0", now.AddHours(-1), now) ||
        !DesktopUpdateSchedule.ShouldPromptAutomatically("0.3.0", "0.3.0", now.AddHours(-25), now))
        throw new Exception("Automatic update prompts must show new versions and snooze a seen one for a day");
    const string installed = "0.3.0";
    if (!DesktopUpdateSchedule.IsStillNewer("0.3.1", installed) ||
        DesktopUpdateSchedule.IsStillNewer("0.3.0", installed) ||
        DesktopUpdateSchedule.IsStillNewer(null, installed))
        throw new Exception("A stored available version must be dropped once installed");
    Console.WriteLine("PASS desktop update schedule (platform-neutral)");
    if (args.Length > 0) return;
}

if (!OperatingSystem.IsWindows()) throw new PlatformNotSupportedException("Native lifecycle acceptance requires Windows; do not count a skip as success.");
if (args.Length > 0)
{
    switch (args[0])
    {
        case "echo":
            // Match the Go sidecar's UTF-8 output and the parent's pipe decoder;
            // a no-window Windows child must not depend on the default code page.
            Console.OutputEncoding = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false);
            Console.WriteLine(Environment.GetEnvironmentVariable("NEXUS_LIFECYCLE_TEST"));
            Console.Error.WriteLine("stderr works");
            return;
        case "graceful":
            await Console.In.ReadToEndAsync();
            await File.WriteAllTextAsync(args[1], "retired");
            return;
        case "leaf":
            await Task.Delay(Timeout.Infinite);
            return;
        case "tree":
            using (var listener = new TcpListener(IPAddress.Loopback, args.Length > 2 ? int.Parse(args[2]) : 0))
            using (Process leaf = Process.Start(Self("leaf"))!)
            {
                listener.Start();
                // Publish readiness only after the writer has closed its handle.
                string pendingPid = args[1] + ".pending";
                await File.WriteAllTextAsync(pendingPid, leaf.Id.ToString());
                File.Move(pendingPid, args[1]);
                await Task.Delay(Timeout.Infinite);
            }
            return;
        case "owner":
            using (SidecarProcessLifetime owned = SidecarProcessLifetime.Start(Self("tree", args[1])))
                await Task.Delay(Timeout.Infinite);
            return;
    }
    throw new ArgumentException("Unknown fixture mode");
}

string root = Path.Combine(Path.GetTempPath(), "Nexus lifecycle " + Guid.NewGuid().ToString("N"));
Directory.CreateDirectory(root);
try
{
    using (Process parent = Process.GetCurrentProcess())
    using (Process child = Process.Start(Self("leaf"))!)
    {
        try
        {
            if (!ComputerUseForegroundBroker.IsOwnedChild(parent, child)
                || ComputerUseForegroundBroker.IsOwnedChild(child, parent)
                || ComputerUseForegroundBroker.IsOwnedChild(parent, parent))
                throw new Exception("Foreground handoff accepted a non-child or rejected an owned live child");
        }
        finally { child.Kill(); await ExpectExited(child); }
        if (ComputerUseForegroundBroker.IsOwnedChild(parent, child))
            throw new Exception("Foreground handoff accepted an exited child");
    }
    Console.WriteLine("PASS native foreground child identity and exit rejection");

    var launch = Self("echo");
    launch.Environment["NEXUS_LIFECYCLE_TEST"] = "unicode 环境 and spaces";
    using (var owned = SidecarProcessLifetime.Start(launch))
    {
        var output = new List<string>();
        var error = new List<string>();
        Task capture = owned.CaptureOutputAsync(output.Add, error.Add);
        await ExpectExited(owned.Process);
        await capture.WaitAsync(TimeSpan.FromSeconds(5));
        if (owned.Process.ExitCode != 0 || !output.Contains("unicode 环境 and spaces") || !error.Contains("stderr works"))
            throw new Exception($"Inherited output/environment round trip failed: exitCode={owned.Process.ExitCode}, stdout={JsonSerializer.Serialize(output)}, stderr={JsonSerializer.Serialize(error)}");
        await owned.StopAsync(TimeSpan.FromSeconds(5));
    }
    Console.WriteLine("PASS output/environment/normal exit");

    string retired = Path.Combine(root, "graceful-retired.txt");
    var graceful = Self("graceful", retired);
    graceful.Environment["NEXUS_DESKTOP_PARENT_PIPE"] = "1";
    using (var owned = SidecarProcessLifetime.Start(graceful))
    {
        await owned.StopAsync(TimeSpan.FromSeconds(5));
        if (!File.Exists(retired) || await File.ReadAllTextAsync(retired) != "retired")
            throw new Exception("Sidecar was killed before graceful retirement");
    }
    var stuck = Self("leaf");
    stuck.Environment["NEXUS_DESKTOP_PARENT_PIPE"] = "1";
    using (var owned = SidecarProcessLifetime.Start(stuck))
    {
        await owned.StopAsync(TimeSpan.FromMilliseconds(500));
        await ExpectExited(owned.Process);
    }
    Console.WriteLine("PASS graceful retirement and bounded forced fallback");

    int port;
    using (var reservation = new TcpListener(IPAddress.Loopback, 0))
    {
        reservation.Start();
        port = ((IPEndPoint)reservation.LocalEndpoint).Port;
    }
    for (int attempt = 0; attempt < 2; attempt++)
    {
        string treePid = Path.Combine(root, $"tree-{attempt}.pid");
        using var owned = SidecarProcessLifetime.Start(Self("tree", treePid, port.ToString()));
        using Process descendant = Process.GetProcessById(await WaitForPid(treePid));
        _ = descendant.Handle;
        await owned.StopAsync(TimeSpan.FromSeconds(5));
        await ExpectExited(descendant);
        await ExpectPortReleased(port);
    }
    Console.WriteLine("PASS stop waits for all descendants and same-port reuse within 5s");

    string crashPid = Path.Combine(root, "crash.pid");
    using (Process owner = Process.Start(Self("owner", crashPid))!)
    {
        try
        {
            using Process descendant = Process.GetProcessById(await WaitForPid(crashPid));
            _ = descendant.Handle;
            owner.Kill(); // Kill only the owner: kernel Job close must terminate its descendants.
            await ExpectExited(owner);
            await ExpectExited(descendant);
        }
        finally { if (!owner.HasExited) owner.Kill(); }
    }
    Console.WriteLine("PASS owner crash closes Job");
}
finally { Directory.Delete(root, recursive: true); }

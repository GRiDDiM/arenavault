// ArenaVault.exe - starts the ArenaVault server with no console window.
// The server opens the app window itself and quits when that window is closed.
// C# 5 so it compiles with the compiler built into Windows.
using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

public static class ArenaVaultLauncher
{
    static string FindNode()
    {
        string[] roots = {
            Environment.GetEnvironmentVariable("ProgramFiles"),
            Environment.GetEnvironmentVariable("ProgramFiles(x86)"),
            Environment.GetEnvironmentVariable("LOCALAPPDATA") == null ? null : Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"), "Programs")
        };
        foreach (string r in roots)
        {
            if (string.IsNullOrEmpty(r)) continue;
            string p = Path.Combine(Path.Combine(r, "nodejs"), "node.exe");
            if (File.Exists(p)) return p;
        }
        string path = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (string dir in path.Split(';'))
        {
            try
            {
                string p = Path.Combine(dir.Trim().Trim('"'), "node.exe");
                if (File.Exists(p)) return p;
            }
            catch { }
        }
        return null;
    }

    [STAThread]
    public static void Main()
    {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string server = Path.Combine(dir, "server.js");
        if (!File.Exists(server))
        {
            MessageBox.Show("server.js was not found next to ArenaVault.exe.\nKeep ArenaVault.exe inside the ArenaVault folder (use the Desktop shortcut to launch it).", "ArenaVault");
            return;
        }
        string node = FindNode();
        if (node == null)
        {
            MessageBox.Show("ArenaVault needs Node.js. Install the LTS version from https://nodejs.org and try again.", "ArenaVault");
            return;
        }
        ProcessStartInfo psi = new ProcessStartInfo(node, "\"" + server + "\"");
        psi.WorkingDirectory = dir;
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.EnvironmentVariables["ARENAVAULT_HIDDEN"] = "1";
        try { Process.Start(psi); }
        catch (Exception e) { MessageBox.Show("Could not start ArenaVault: " + e.Message, "ArenaVault"); }
    }
}

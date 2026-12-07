using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

internal static class WorkbenchLauncher
{
    [STAThread]
    private static void Main()
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string runtime = Path.Combine(root, @"node_modules\electron\dist\electron.exe");
        if (!File.Exists(runtime))
            runtime = Path.Combine(root, @"node_modules\.workbench-electron-test\electron.exe");
        try
        {
            if (!File.Exists(runtime) || !File.Exists(Path.Combine(root, @"dist\index.html")))
                throw new FileNotFoundException("请将启动程序放在已构建的工作台根目录，确保 dist 和 node_modules 目录齐全。");
            Process.Start(new ProcessStartInfo(runtime, ".") { WorkingDirectory = root, UseShellExecute = false });
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "工作台启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}

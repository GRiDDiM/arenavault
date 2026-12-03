// ArenaVault collection scanner.
// Read-only: opens the running MTGA.exe with VM_READ access and looks for the
// .NET Dictionary<int,int> that maps Arena card ids (grpId) -> owned count.
// A Dictionary<int,int> entry is laid out as { int hashCode; int next; int key; int value; }
// and for int keys hashCode == key, which makes the entries easy to recognise.
// Written for C# 5 (the compiler built into Windows PowerShell 5.1).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class ArenaScan
{
    [StructLayout(LayoutKind.Sequential)]
    public struct MBI
    {
        public ulong BaseAddress;
        public ulong AllocationBase;
        public uint AllocationProtect;
        public uint Pad1;
        public ulong RegionSize;
        public uint State;
        public uint Protect;
        public uint Type;
        public uint Pad2;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr VirtualQueryEx(IntPtr h, IntPtr addr, out MBI info, IntPtr len);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool ReadProcessMemory(IntPtr h, IntPtr addr, byte[] buf, IntPtr size, out IntPtr read);

    class Block
    {
        public ulong Addr;
        public List<int> Keys = new List<int>();
        public List<int> Vals = new List<int>();
        public int Known;
    }

    const int MAX_KEY = 5000000;

    static bool IsEntry(int[] a, int j)
    {
        int h = a[j], nx = a[j + 1], k = a[j + 2], v = a[j + 3];
        return h == k && k > 0 && k < MAX_KEY && v >= 0 && v <= 1000 && nx >= -1 && nx < 10000000;
    }

    static bool IsFree(int[] a, int j)
    {
        // Mono: freed entries get hashCode = -1. Newer .NET: next < -1.
        return a[j] < 0 || a[j + 1] < -1;
    }

    static void ScanInts(int[] a, int n, ulong baseAddr, HashSet<int> known, List<Block> blocks)
    {
        int i = 0;
        while (i + 3 < n)
        {
            if (a[i] == a[i + 2] && a[i + 3] >= 1 && a[i + 3] <= 1000 && IsEntry(a, i))
            {
                int j = i;
                int gaps = 0;
                Block b = new Block();
                b.Addr = baseAddr + (ulong)i * 4;
                HashSet<int> seen = new HashSet<int>();
                while (j + 3 < n)
                {
                    if (IsEntry(a, j))
                    {
                        int k = a[j + 2];
                        if (!seen.Add(k)) break;
                        if (a[j + 3] > 0)
                        {
                            b.Keys.Add(k);
                            b.Vals.Add(a[j + 3]);
                            if (known.Contains(k)) b.Known++;
                        }
                        gaps = 0;
                    }
                    else if (IsFree(a, j))
                    {
                        gaps++;
                        if (gaps > 256) break;
                    }
                    else break;
                    j += 4;
                }
                if (b.Keys.Count >= 100 && blocks.Count < 5000) blocks.Add(b);
                i = (b.Keys.Count >= 3) ? j : i + 1;
            }
            else i++;
        }
    }

    static string Err(string msg)
    {
        return "{\"error\":\"" + msg.Replace("\\", "\\\\").Replace("\"", "'") + "\"}";
    }

    public static string Run(string idsFile)
    {
        HashSet<int> known = new HashSet<int>();
        if (!string.IsNullOrEmpty(idsFile) && File.Exists(idsFile))
        {
            foreach (string line in File.ReadAllLines(idsFile))
            {
                int x;
                if (int.TryParse(line.Trim(), out x)) known.Add(x);
            }
        }

        Process[] ps = Process.GetProcessesByName("MTGA");
        if (ps.Length == 0) return Err("MTG Arena is not running. Start Arena, open your Collection once, then sync.");
        Process p = ps[0];
        IntPtr h = OpenProcess(0x0400 | 0x0010, false, p.Id); // QUERY_INFORMATION | VM_READ
        if (h == IntPtr.Zero) return Err("Could not open MTGA.exe for reading (Windows error " + Marshal.GetLastWin32Error() + "). Try running ArenaVault as administrator.");

        List<Block> blocks = new List<Block>();
        ulong addr = 0, scanned = 0;
        int regions = 0;
        int mbiSize = Marshal.SizeOf(typeof(MBI));
        const int CHUNK = 64 * 1024 * 1024;
        byte[] buf = new byte[CHUNK];
        int[] ints = new int[CHUNK / 4];
        Stopwatch sw = Stopwatch.StartNew();

        while (addr < 0x7FFFFFFFFFFFUL)
        {
            MBI m;
            if (VirtualQueryEx(h, new IntPtr((long)addr), out m, new IntPtr(mbiSize)) == IntPtr.Zero) break;
            ulong next = m.BaseAddress + m.RegionSize;
            if (next <= addr) break;
            if (m.State == 0x1000 && m.Protect == 0x04 && m.Type == 0x20000) // COMMIT, READWRITE, PRIVATE
            {
                regions++;
                ulong off = 0;
                while (off < m.RegionSize)
                {
                    int len = (int)Math.Min((ulong)CHUNK, m.RegionSize - off);
                    IntPtr read;
                    if (ReadProcessMemory(h, new IntPtr((long)(m.BaseAddress + off)), buf, new IntPtr(len), out read))
                    {
                        int got = (int)read.ToInt64();
                        int n = got / 4;
                        Buffer.BlockCopy(buf, 0, ints, 0, n * 4);
                        ScanInts(ints, n, m.BaseAddress + off, known, blocks);
                        scanned += (ulong)got;
                    }
                    off += (ulong)len;
                }
            }
            addr = next;
        }
        CloseHandle(h);

        blocks.Sort(delegate (Block x, Block y)
        {
            if (x.Known != y.Known) return y.Known.CompareTo(x.Known);
            return y.Keys.Count.CompareTo(x.Keys.Count);
        });

        StringBuilder sb = new StringBuilder();
        sb.Append("{\"pid\":").Append(p.Id)
          .Append(",\"scannedMB\":").Append(scanned / (1024 * 1024))
          .Append(",\"regions\":").Append(regions)
          .Append(",\"knownIds\":").Append(known.Count)
          .Append(",\"seconds\":").Append(sw.Elapsed.TotalSeconds.ToString("0.0", CultureInfo.InvariantCulture))
          .Append(",\"blockCount\":").Append(blocks.Count)
          .Append(",\"blocks\":[");
        int take = Math.Min(8, blocks.Count);
        for (int bi = 0; bi < take; bi++)
        {
            Block b = blocks[bi];
            if (bi > 0) sb.Append(',');
            sb.Append("{\"addr\":\"0x").Append(b.Addr.ToString("X")).Append("\",\"count\":").Append(b.Keys.Count)
              .Append(",\"known\":").Append(b.Known).Append(",\"cards\":[");
            for (int c = 0; c < b.Keys.Count; c++)
            {
                if (c > 0) sb.Append(',');
                sb.Append('[').Append(b.Keys[c]).Append(',').Append(b.Vals[c]).Append(']');
            }
            sb.Append("]}");
        }
        sb.Append("]}");
        return sb.ToString();
    }
}

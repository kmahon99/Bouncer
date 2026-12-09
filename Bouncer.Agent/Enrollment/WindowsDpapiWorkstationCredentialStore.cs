using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json;

namespace Bouncer.Enrollment;

public interface IWorkstationCredentialStore
{
    string? TryLoad(string installationId);
    void Save(string installationId, string credential);
    void Delete();
}

public interface IWorkstationCredentialProtector
{
    byte[] Protect(byte[] plaintext);
    byte[] Unprotect(byte[] protectedBytes);
}

public sealed class WindowsDpapiWorkstationCredentialStore : IWorkstationCredentialStore
{
    private const string FileName = "workstation-credential.bin";
    private readonly string _directory;
    private readonly string _filePath;
    private readonly IWorkstationCredentialProtector _protector;

    public WindowsDpapiWorkstationCredentialStore(string? directory = null, IWorkstationCredentialProtector? protector = null)
    {
        _directory = directory ?? Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Bouncer");
        _filePath = Path.Combine(_directory, FileName);
        _protector = protector ?? new WindowsDpapiWorkstationCredentialProtector();
    }

    public string? TryLoad(string installationId)
    {
        ValidateInstallationId(installationId);
        if (!File.Exists(_filePath)) return null;

        var protectedBytes = File.ReadAllBytes(_filePath);
        var plaintext = _protector.Unprotect(protectedBytes);
        try
        {
            var envelope = JsonSerializer.Deserialize<CredentialEnvelope>(plaintext);
            if (envelope is null || !Guid.TryParse(envelope.InstallationId, out _) ||
                !IsCredentialFormatValid(envelope.Credential))
                throw new CryptographicException("The protected workstation credential is invalid.");

            return string.Equals(envelope.InstallationId, installationId, StringComparison.OrdinalIgnoreCase)
                ? envelope.Credential
                : null;
        }
        catch (JsonException exception)
        {
            throw new CryptographicException("The protected workstation credential is invalid.", exception);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(plaintext);
            CryptographicOperations.ZeroMemory(protectedBytes);
        }
    }

    public void Save(string installationId, string credential)
    {
        ValidateInstallationId(installationId);
        if (!IsCredentialFormatValid(credential))
            throw new ArgumentException("A valid workstation credential is required.", nameof(credential));

        Directory.CreateDirectory(_directory);
        var plaintext = JsonSerializer.SerializeToUtf8Bytes(new CredentialEnvelope(installationId, credential));
        byte[] protectedBytes;
        try
        {
            protectedBytes = _protector.Protect(plaintext);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(plaintext);
        }

        var temporaryPath = Path.Combine(_directory, $".{FileName}.{Guid.NewGuid():N}.tmp");
        try
        {
            using (var stream = new FileStream(temporaryPath, FileMode.CreateNew, FileAccess.Write, FileShare.None,
                       4096, FileOptions.WriteThrough))
            {
                stream.Write(protectedBytes);
                stream.Flush(flushToDisk: true);
            }

            File.Move(temporaryPath, _filePath, overwrite: true);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(protectedBytes);
            if (File.Exists(temporaryPath)) File.Delete(temporaryPath);
        }
    }

    public void Delete()
    {
        if (File.Exists(_filePath)) File.Delete(_filePath);
    }

    private static void ValidateInstallationId(string installationId)
    {
        if (!Guid.TryParse(installationId, out _))
            throw new ArgumentException("A valid workstation installation ID is required.", nameof(installationId));
    }

    private static bool IsCredentialFormatValid(string? credential) =>
        credential is { Length: 69 } && credential.StartsWith("bwc1_", StringComparison.Ordinal) &&
        IsHex(credential.AsSpan(5));

    private static bool IsHex(ReadOnlySpan<char> value)
    {
        foreach (var character in value)
            if (!Uri.IsHexDigit(character)) return false;
        return value.Length == 64;
    }

    private sealed record CredentialEnvelope(string InstallationId, string Credential);
}

public sealed class WindowsDpapiWorkstationCredentialProtector : IWorkstationCredentialProtector
{
    private const int CryptProtectUiForbidden = 0x1;

    public byte[] Protect(byte[] input)
    {
        EnsureWindows();
        var inputBlob = Allocate(input);
        try
        {
            if (!CryptProtectData(ref inputBlob, "Bouncer workstation credential", IntPtr.Zero,
                    IntPtr.Zero, IntPtr.Zero, CryptProtectUiForbidden, out var outputBlob))
            {
                var error = new Win32Exception(Marshal.GetLastWin32Error());
                throw new CryptographicException($"Windows could not protect the workstation credential: {error.Message}", error);
            }
            return CopyAndFree(outputBlob);
        }
        finally
        {
            FreeAndClear(inputBlob);
        }
    }

    public byte[] Unprotect(byte[] input)
    {
        EnsureWindows();
        var inputBlob = Allocate(input);
        try
        {
            if (!CryptUnprotectData(ref inputBlob, out var description, IntPtr.Zero,
                    IntPtr.Zero, IntPtr.Zero, CryptProtectUiForbidden, out var outputBlob))
            {
                var error = new Win32Exception(Marshal.GetLastWin32Error());
                throw new CryptographicException($"Windows could not unprotect the workstation credential: {error.Message}", error);
            }

            if (description != IntPtr.Zero) LocalFree(description);
            return CopyAndFree(outputBlob);
        }
        finally
        {
            FreeAndClear(inputBlob);
        }
    }

    private static DataBlob Allocate(byte[] bytes)
    {
        var pointer = Marshal.AllocHGlobal(bytes.Length);
        Marshal.Copy(bytes, 0, pointer, bytes.Length);
        return new DataBlob { Length = bytes.Length, Data = pointer };
    }

    private static byte[] CopyAndFree(DataBlob blob)
    {
        try
        {
            var result = new byte[blob.Length];
            Marshal.Copy(blob.Data, result, 0, blob.Length);
            return result;
        }
        finally
        {
            if (blob.Data != IntPtr.Zero)
            {
                var zeros = new byte[blob.Length];
                Marshal.Copy(zeros, 0, blob.Data, blob.Length);
                LocalFree(blob.Data);
            }
        }
    }

    private static void FreeAndClear(DataBlob blob)
    {
        if (blob.Data == IntPtr.Zero) return;
        Marshal.Copy(new byte[blob.Length], 0, blob.Data, blob.Length);
        Marshal.FreeHGlobal(blob.Data);
    }

    private static void EnsureWindows()
    {
        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("Windows DPAPI credential storage is available only on Windows.");
    }

    [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CryptProtectData(ref DataBlob dataIn, string description,
        IntPtr optionalEntropy, IntPtr reserved, IntPtr prompt, int flags, out DataBlob dataOut);

    [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CryptUnprotectData(ref DataBlob dataIn, out IntPtr description,
        IntPtr optionalEntropy, IntPtr reserved, IntPtr prompt, int flags, out DataBlob dataOut);

    [DllImport("kernel32.dll")]
    private static extern IntPtr LocalFree(IntPtr memory);

    [StructLayout(LayoutKind.Sequential)]
    private struct DataBlob
    {
        public int Length;
        public IntPtr Data;
    }
}

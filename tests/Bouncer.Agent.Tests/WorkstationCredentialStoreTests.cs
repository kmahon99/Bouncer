using System.Security.Cryptography;
using System.Text;
using Bouncer.Enrollment;
using Microsoft.VisualStudio.TestTools.UnitTesting;

namespace Bouncer.Agent.Tests;

[TestClass]
public class WorkstationCredentialStoreTests
{
    [TestMethod]
    public void SaveAndLoad_ProtectsCredentialAtRestAndScopesItToInstallation()
    {
        var directory = Path.Combine(Path.GetTempPath(), $"bouncer-credential-test-{Guid.NewGuid():N}");
        var installationId = Guid.NewGuid().ToString();
        const string secret = "bwc1_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        try
        {
            var store = new WindowsDpapiWorkstationCredentialStore(directory, new TestProtector());
            store.Save(installationId, secret);

            Assert.AreEqual(secret, store.TryLoad(installationId));
            Assert.IsNull(store.TryLoad(Guid.NewGuid().ToString()));
            var fileBytes = File.ReadAllBytes(Path.Combine(directory, "workstation-credential.bin"));
            Assert.IsFalse(Encoding.UTF8.GetString(fileBytes).Contains(secret, StringComparison.Ordinal));
        }
        finally
        {
            if (Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
        }
    }

    [TestMethod]
    public void Load_TamperedCiphertextFailsClosed()
    {
        var directory = Path.Combine(Path.GetTempPath(), $"bouncer-credential-test-{Guid.NewGuid():N}");
        try
        {
            var store = new WindowsDpapiWorkstationCredentialStore(directory, new TestProtector());
            store.Save(Guid.NewGuid().ToString(), "bwc1_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");
            var path = Path.Combine(directory, "workstation-credential.bin");
            var bytes = File.ReadAllBytes(path);
            bytes[^1] ^= 0x40;
            File.WriteAllBytes(path, bytes);

            Assert.ThrowsException<CryptographicException>(() => store.TryLoad(Guid.NewGuid().ToString()));
        }
        finally
        {
            if (Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
        }
    }

    [TestMethod]
    public void Delete_RemovesProtectedCredential()
    {
        var directory = Path.Combine(Path.GetTempPath(), $"bouncer-credential-test-{Guid.NewGuid():N}");
        var installationId = Guid.NewGuid().ToString();
        try
        {
            var store = new WindowsDpapiWorkstationCredentialStore(directory, new TestProtector());
            store.Save(installationId, "bwc1_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");
            store.Delete();
            Assert.IsNull(store.TryLoad(installationId));
        }
        finally
        {
            if (Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
        }
    }

    [TestMethod]
    public void DpapiProtector_UsesCurrentWindowsProfileWhenAvailable()
    {
        if (!OperatingSystem.IsWindows()) Assert.Inconclusive("DPAPI storage is Windows-only.");
        var protector = new WindowsDpapiWorkstationCredentialProtector();
        var plaintext = Encoding.UTF8.GetBytes("credential-storage-test");
        try
        {
            var protectedBytes = protector.Protect(plaintext);
            CollectionAssert.AreNotEqual(plaintext, protectedBytes);
            CollectionAssert.AreEqual(plaintext, protector.Unprotect(protectedBytes));
        }
        catch (CryptographicException exception) when
            (exception.InnerException is System.ComponentModel.Win32Exception { NativeErrorCode: 2 })
        {
            Assert.Inconclusive("The test process has no loaded Windows user profile for DPAPI.");
        }
    }

    private sealed class TestProtector : IWorkstationCredentialProtector
    {
        public byte[] Protect(byte[] plaintext) => Encoding.UTF8.GetBytes(Convert.ToBase64String(plaintext));

        public byte[] Unprotect(byte[] protectedBytes)
        {
            try { return Convert.FromBase64String(Encoding.UTF8.GetString(protectedBytes)); }
            catch (FormatException exception) { throw new CryptographicException("Test ciphertext is invalid.", exception); }
        }
    }
}

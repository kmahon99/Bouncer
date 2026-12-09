using System;
using System.IO;
using System.Threading;

namespace Bouncer.Enrollment;

public sealed class WorkstationEnrollmentRequestIdStore
{
    private static readonly Mutex StoreMutex = new(false, @"Local\BouncerEnrollmentRequestIdStore");
    private readonly string _directory;
    private readonly string _filePath;

    public WorkstationEnrollmentRequestIdStore(string? baseDirectory = null)
    {
        _directory = baseDirectory ?? Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Bouncer");
        _filePath = Path.Combine(_directory, "workstation-enrollment-request-id.txt");
    }

    public string GetOrCreateRequestId()
    {
        StoreMutex.WaitOne();
        try
        {
            Directory.CreateDirectory(_directory);
            if (File.Exists(_filePath) && Guid.TryParse(File.ReadAllText(_filePath).Trim(), out var existingId) && existingId != Guid.Empty)
                return existingId.ToString();

            var requestId = Guid.NewGuid();
            var temporaryPath = _filePath + ".tmp";
            File.WriteAllText(temporaryPath, requestId.ToString());
            File.Move(temporaryPath, _filePath, overwrite: true);
            return requestId.ToString();
        }
        finally
        {
            StoreMutex.ReleaseMutex();
        }
    }
}

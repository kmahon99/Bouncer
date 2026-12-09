using Bouncer.Enrollment;
using Microsoft.VisualStudio.TestTools.UnitTesting;

namespace Bouncer.Agent.Tests;

[TestClass]
public class WorkstationEnrollmentRequestIdStoreTests
{
    [TestMethod]
    public void GetOrCreateRequestId_PersistsSameIdAcrossStoreInstances()
    {
        var directory = Path.Combine(Path.GetTempPath(), $"bouncer-enrollment-test-{Guid.NewGuid():N}");
        try
        {
            var first = new WorkstationEnrollmentRequestIdStore(directory).GetOrCreateRequestId();
            var second = new WorkstationEnrollmentRequestIdStore(directory).GetOrCreateRequestId();

            Assert.AreEqual(first, second);
            Assert.IsTrue(Guid.TryParse(first, out _));
        }
        finally
        {
            if (Directory.Exists(directory))
                Directory.Delete(directory, recursive: true);
        }
    }
}

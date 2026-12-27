// A foreground server and its descendants in a private Windows job. The kernel assigns the job before the server's
// first instruction, so a crash cannot leave a worker behind in the gap between spawn and assignment.
using System.Collections;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
using Pi.Core;

namespace Pi;

/// <summary>The server process the app created, and the lifetime of its job.</summary>
sealed unsafe partial class PiJob(SafeFileHandle job, Process process) : IDisposable
{
	bool disposed;

	/// <summary>Completes when the foreground server exits.</summary>
	public Task WaitAsync(CancellationToken cancellation) => process.WaitForExitAsync(cancellation);

	/// <summary>The exit status, once the foreground server has stopped.</summary>
	public int ExitCode => process.ExitCode;

	/// <summary>Checks the kernel's peer PID on this connection, not a PID from a file or a protocol reply.</summary>
	public bool Owns(SafePipeHandle pipe) =>
		!disposed && GetNamedPipeServerProcessId(pipe, out uint pid) && pid == process.Id && !process.HasExited;

	/// <summary>Starts the CLI in a non-inherited job without a shell, console, or output capture.</summary>
	public static PiJob Start(PiHubRuntime runtime, PiChoice target)
	{
		var job = CreateJobObject(0, 0);
		try
		{
			if (job.IsInvalid) throw new Win32Exception();
			var limits = new JobLimits { LimitFlags = 0x2000 }; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
			if (!SetInformationJobObject(job, 9, &limits, (uint)sizeof(JobLimits))) throw new Win32Exception();
			using var server = Spawn(runtime, target, job, out int pid);
			var process = Process.GetProcessById(pid);
			try
			{
				// Pin the same PID for our lifetime before releasing the handle CreateProcess returned.
				_ = process.SafeHandle;
				return new PiJob(job, process);
			}
			catch
			{
				process.Dispose();
				throw;
			}
		}
		catch
		{
			job.Dispose();
			throw;
		}
	}

	/// <summary>Closes the last job handle, ending only the processes the kernel put in this job.</summary>
	public void EndJob() => job.Dispose();

	/// <inheritdoc/>
	public void Dispose()
	{
		disposed = true;
		EndJob();
		process.Dispose();
	}

	static SafeProcessHandle Spawn(PiHubRuntime runtime, PiChoice target, SafeFileHandle job, out int pid)
	{
		nuint bytes = 0;
		InitializeProcThreadAttributeList(0, 1, 0, ref bytes);
		if (bytes == 0) throw new Win32Exception();
		nint attributes = Marshal.AllocHGlobal(checked((int)bytes));
		try
		{
			if (!InitializeProcThreadAttributeList(attributes, 1, 0, ref bytes)) throw new Win32Exception();
			try
			{
				return Create(runtime, target, job, attributes, out pid);
			}
			finally
			{
				DeleteProcThreadAttributeList(attributes);
			}
		}
		finally
		{
			Marshal.FreeHGlobal(attributes);
		}
	}

	static SafeProcessHandle Create(PiHubRuntime runtime, PiChoice target, SafeFileHandle job, nint attributes,
		out int pid)
	{
		nint jobHandle = job.DangerousGetHandle();
		const nuint JobList = 0x0002000D; // PROC_THREAD_ATTRIBUTE_JOB_LIST
		if (!UpdateProcThreadAttribute(attributes, 0, JobList, &jobHandle, (nuint)sizeof(nint), 0, 0))
			throw new Win32Exception();
		// CreateProcess may modify its command line. The output is not inherited: foreground Roam prints an owner link.
		char[] command = [.. runtime.ServerCommand(target), '\0'];
		string environment = ChildEnvironment();
		var startup = new StartupInfoEx { Size = (uint)sizeof(StartupInfoEx), Attributes = attributes };
		const uint Flags = 0x08000000 | 0x00080000 | 0x00000400; // NO_WINDOW | EXTENDED_STARTUPINFO | UNICODE_ENVIRONMENT
		fixed (char* line = command, env = environment)
		{
			if (!CreateProcess(runtime.Node, line, 0, 0, false, Flags, env, Path.GetDirectoryName(runtime.Node)!,
				&startup, out var info)) throw new Win32Exception();
			using var thread = new SafeFileHandle(info.Thread, true);
			pid = checked((int)info.Pid);
			return new SafeProcessHandle(info.Process, true);
		}
	}

	static string ChildEnvironment()
	{
		// A caller's Node preloads or a Roam supervisor's pinned directories must not override this launch.
		var blocked = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
		{
			"NODE_OPTIONS", "NODE_PATH", "PI_ROAM_PI_DIRS", "PI_ROAM_HAND_OVER",
		};
		return string.Join('\0', Environment.GetEnvironmentVariables().Cast<DictionaryEntry>()
			.Where(entry => !blocked.Contains((string)entry.Key))
			.OrderBy(entry => (string)entry.Key, StringComparer.OrdinalIgnoreCase)
			.Select(entry => $"{entry.Key}={entry.Value}")) + "\0\0";
	}

	[StructLayout(LayoutKind.Sequential)]
	struct JobLimits
	{
		public long PerProcessUserTime, PerJobUserTime;
		public uint LimitFlags;
		public nuint MinimumWorkingSet, MaximumWorkingSet;
		public uint ActiveProcessLimit;
		public nuint Affinity;
		public uint PriorityClass, SchedulingClass;
		public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes;
		public nuint ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
	}

	[StructLayout(LayoutKind.Sequential)]
	struct StartupInfoEx
	{
		public uint Size;
		public nint Reserved, Desktop, Title;
		public uint X, Y, Width, Height, XChars, YChars, FillAttribute, Flags;
		public ushort ShowWindow, ReservedBytes;
		public nint ReservedData, Input, Output, Error, Attributes;
	}

	[StructLayout(LayoutKind.Sequential)]
	struct ProcessInfo
	{
		public nint Process, Thread;
		public uint Pid, Tid;
	}

	[LibraryImport("kernel32.dll", EntryPoint = "CreateJobObjectW", SetLastError = true)]
	private static partial SafeFileHandle CreateJobObject(nint security, nint name);

	[LibraryImport("kernel32.dll", SetLastError = true)]
	[return: MarshalAs(UnmanagedType.Bool)]
	private static partial bool SetInformationJobObject(SafeFileHandle job, int kind, JobLimits* limits, uint length);

	[LibraryImport("kernel32.dll", SetLastError = true)]
	[return: MarshalAs(UnmanagedType.Bool)]
	private static partial bool InitializeProcThreadAttributeList(nint list, uint count, uint flags, ref nuint size);

	[LibraryImport("kernel32.dll", SetLastError = true)]
	[return: MarshalAs(UnmanagedType.Bool)]
	private static partial bool UpdateProcThreadAttribute(nint list, uint flags, nuint attribute, nint* value,
		nuint size, nint previous, nint returned);

	[LibraryImport("kernel32.dll")]
	private static partial void DeleteProcThreadAttributeList(nint list);

	[LibraryImport("kernel32.dll", EntryPoint = "CreateProcessW", StringMarshalling = StringMarshalling.Utf16,
		SetLastError = true)]
	[return: MarshalAs(UnmanagedType.Bool)]
	private static partial bool CreateProcess(string application, char* command, nint processSecurity,
		nint threadSecurity, [MarshalAs(UnmanagedType.Bool)] bool inherit, uint flags, char* environment,
		string currentDirectory, StartupInfoEx* startup, out ProcessInfo process);

	[LibraryImport("kernel32.dll")]
	[return: MarshalAs(UnmanagedType.Bool)]
	private static partial bool GetNamedPipeServerProcessId(SafePipeHandle pipe, out uint pid);
}

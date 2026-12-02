// INPUT: Check outcomes, prompt history, and version strings.
// OUTPUT: Automatic update cadence, prompt de-duplication, and version ordering.
// POS: Pure update policy shared by the checker and platform-neutral lifecycle tests; no I/O.

namespace Nexus.Desktop.Update;

/// <summary>自动检查节奏与自动提示去重；纯函数，便于平台无关测试。</summary>
internal static class DesktopUpdateSchedule
{
    /// <summary>成功检查后的下一次间隔。</summary>
    public static readonly TimeSpan CheckInterval = TimeSpan.FromHours(4);

    /// <summary>调度器醒来判断是否到期的频率；睡眠唤醒后也能及时补检查。</summary>
    public static readonly TimeSpan TickInterval = TimeSpan.FromMinutes(1);

    /// <summary>自动提示同一版本的最短间隔；“稍后”只推迟一天。</summary>
    public static readonly TimeSpan PromptSnoozeInterval = TimeSpan.FromHours(24);

    private static readonly TimeSpan[] RetryDelays =
    [
        TimeSpan.FromMinutes(2),
        TimeSpan.FromMinutes(5),
        TimeSpan.FromMinutes(15),
        TimeSpan.FromMinutes(30),
        TimeSpan.FromHours(1),
    ];

    public static DateTimeOffset NextCheck(DateTimeOffset after, int consecutiveFailures) =>
        consecutiveFailures <= 0
            ? after + CheckInterval
            : after + RetryDelays[Math.Min(consecutiveFailures, RetryDelays.Length) - 1];

    public static bool ShouldPromptAutomatically(
        string version,
        string? lastPromptedVersion,
        DateTimeOffset? lastPromptedAt,
        DateTimeOffset now) =>
        !string.Equals(version, lastPromptedVersion, StringComparison.Ordinal) ||
        lastPromptedAt is null ||
        now - lastPromptedAt.Value >= PromptSnoozeInterval;

    /// <summary>持久化的“有可用更新”只在仍比当前版本新时保留。</summary>
    public static bool IsStillNewer(string? storedVersion, string currentVersion) =>
        !string.IsNullOrWhiteSpace(storedVersion) &&
        new ComparableVersion(storedVersion) > new ComparableVersion(currentVersion);
}

internal sealed class ComparableVersion : IComparable<ComparableVersion>
{
    private readonly IReadOnlyList<int> parts;

    public ComparableVersion(string rawValue)
    {
        string normalized = GitHubReleaseVersionNormalizer.VersionFrom(rawValue);
        string baseVersion = normalized.Split(['-', '+'], 2, StringSplitOptions.TrimEntries)[0];
        parts = baseVersion
            .Split('.', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(part => int.TryParse(part, out int value) ? value : 0)
            .ToList();
    }

    public static bool operator >(ComparableVersion left, ComparableVersion right) => left.CompareTo(right) > 0;

    public static bool operator <(ComparableVersion left, ComparableVersion right) => left.CompareTo(right) < 0;

    public int CompareTo(ComparableVersion? other)
    {
        if (other is null)
        {
            return 1;
        }

        int count = Math.Max(parts.Count, other.parts.Count);
        for (int index = 0; index < count; index++)
        {
            int left = index < parts.Count ? parts[index] : 0;
            int right = index < other.parts.Count ? other.parts[index] : 0;
            int comparison = left.CompareTo(right);
            if (comparison != 0)
            {
                return comparison;
            }
        }
        return 0;
    }
}

internal static class GitHubReleaseVersionNormalizer
{
    public static string VersionFrom(string rawValue)
    {
        string trimmed = rawValue.Trim();
        return trimmed.StartsWith("v", StringComparison.OrdinalIgnoreCase)
            ? trimmed[1..]
            : trimmed;
    }
}
